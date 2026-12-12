import {digest,machineName,unit} from "../xml/cursor.js";
import {readCatalogue} from "../xml/catalog.js";
import {object,stable,keyOf,type Archive,type Position,type Replay} from "../finding/files.js";
import {Federation} from "./resolve.js";

export const budgetLimit=2*1024*1024;
const itemCap=6400;
type Request={branch:string;folder:string;id:string;through:number;budget:number};
type Material={source:Position;data:string};
function request(raw:unknown):Request{
 const r=object(raw,["branch","folder","id","through","budget"]);
 return {branch:machineName(r.branch),folder:machineName(r.folder),id:machineName(r.id),
  through:unit(r.through,0,4_000_000_000,"catalog viewing time"),budget:unit(r.budget,1,budgetLimit,"catalog view byte allowance")};
}
function result(archive:Pick<Archive,"entries">,wanted:Request){
 const linked=new Federation(archive,wanted.through).connect(wanted,wanted.id,false);
 if(!linked.available) return {ready:false as const,cause:linked.issue.message};
 const {entry:{piece,name},routes}=linked;
 const shape={entry:{name,heading:piece.heading,category:piece.category,owner:piece.owner},
  related:routes.map(row=>({name:row.name,role:row.role,heading:row.heading}))};
 return {ready:true as const,shape,ranges:stable([...linked.entry.points,...routes.flatMap(row=>row.proof)])};
}

function position(raw:unknown):Position{
 const value=object(raw,["source","branch","folder","offset","end","hash"]);
 const offset=unit(value.offset,0,14*1024*1024-1,"catalog evidence starts");
 const end=unit(value.end,offset+1,Math.min(14*1024*1024,offset+12*1024),"catalog evidence ends");
 if(typeof value.hash!=="string" || !/^[a-f0-9]{64}$/.test(value.hash)) throw new TypeError("invalid record digest");
 return {source:machineName(value.source),branch:machineName(value.branch),folder:machineName(value.folder),
  offset,end,hash:value.hash};
}

function restore(data:Buffer,where:Position){
 const prefix=Buffer.from('<directory><branch code="'+where.branch+'"><folder code="'+where.folder+'">');
 const suffix=Buffer.from("</folder></branch></directory>");
 const recovered=readCatalogue(where.source,Buffer.concat([prefix,data,suffix]),47);
 if(recovered.notices.length || recovered.rows.length!==1 || recovered.rows[0].origin.offset!==prefix.length ||
    recovered.rows[0].origin.end!==prefix.length+data.length) throw new RangeError("archival proof must reconstruct exactly one holding");
 const row=recovered.rows[0].entry;
 if(row.type==="piece" && row.access!=="public") throw new TypeError("archive parcel contains restricted material");
 return {entry:row,source:where};
}

export async function parcel(archive:Archive,input:unknown,read:Replay){
 const wanted=request(input);
 const found=result(archive,wanted);
 if(!found.ready) return {made:false as const,cause:found.cause};
 const bytes=found.ranges.reduce((sum,item)=>sum+item.end-item.offset,0);
 if(bytes>wanted.budget || found.ranges.length>itemCap) return {made:false as const,cause:"complete record evidence exceeds allowance",bytes};
 const proofs:Material[]=[];
 for(const source of found.ranges){
  const data=await read(source);
  if(!data || data.length!==source.end-source.offset || digest(data)!==source.hash) {
   return {made:false as const,cause:"catalog record location cannot be read",source};
  }
  proofs.push({source:position(source),data:data.toString("base64")});
 }
 const body={type:"FINDING-AID-1",request:wanted,result:found.shape,proofs,bytes};
 const wrapper={...body,stamp:digest(Buffer.from(JSON.stringify(body)))};
 verifyParcel(wrapper);
 return {made:true as const,parcel:wrapper};
}

export function verifyParcel(raw:unknown){
 const value=object(raw,["type","request","result","proofs","bytes","stamp"]);
 if(value.type!=="FINDING-AID-1" || !Array.isArray(value.proofs) || !value.proofs.length || value.proofs.length>itemCap) {
  throw new TypeError("unsupported finding aid receipt");
 }
 const wanted=request(value.request);
 const bytes=unit(value.bytes,1,wanted.budget,"record proof allowance");
 let counted=0;
 const material:Material[]=[];
 const store:Archive["entries"]=[];
 const spans=new Set<string>();
 for(const parcel of value.proofs){
  const row=object(parcel,["source","data"]);
  const source=position(row.source);
  if(source.branch!==wanted.branch || source.folder!==wanted.folder) throw new RangeError("record proof is in a different holding");
  const len=source.end-source.offset;
  counted+=len;
  const id=keyOf(source);
  if(counted>bytes || spans.has(id) || typeof row.data!=="string" || row.data.length!==Math.ceil(len/3)*4) {
   throw new RangeError("finding aid has invalid proof ranges");
  }
  const restored=Buffer.from(row.data,"base64");
  if(restored.length!==len || restored.toString("base64")!==row.data || digest(restored)!==source.hash) {
   throw new RangeError("record range checksum differs");
  }
  const item=restore(restored,source);
  if(item.entry.at>wanted.through) throw new RangeError("record appeared after the view cutoff");
  store.push(item);
  spans.add(id);
  material.push({source,data:row.data});
 }
 const found=result({entries:store},wanted);
 if(counted!==bytes || !found.ready || JSON.stringify(found.shape)!==JSON.stringify(value.result) ||
    JSON.stringify(found.ranges.map(position))!==JSON.stringify(material.map(row=>row.source))) throw new RangeError("results do not agree with found evidence");
 const body={type:value.type,request:wanted,result:found.shape,proofs:material,bytes};
 if(value.stamp!==digest(Buffer.from(JSON.stringify(body)))) throw new RangeError("finding aid receipt digest differs");
 return {request:wanted,result:found.shape,ranges:found.ranges,bytes};
}

export async function revisit(raw:unknown,read:Replay){
 const report=verifyParcel(raw);
 const missing=[];
 for(const source of report.ranges){
  const bytes=await read(source);
  if(!bytes || bytes.length!==source.end-source.offset || digest(bytes)!==source.hash) missing.push(source);
 }
 return {report,present:missing.length===0,missing};
}
