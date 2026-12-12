import {digest,machineName,unit} from "../xml/cursor.js";
import {object,stable,type Archive,type Replay} from "../finding/files.js";
import {parcel,verifyParcel,budgetLimit} from "./portable.js";
type Envelope=Extract<Awaited<ReturnType<typeof parcel>>,{made:true}>["parcel"];
type Checkout={desk:string;branch:string;folder:string;id:string;cap:number};
const maximum=8*1024*1024;
function checks(raw:unknown) {
 if(!Array.isArray(raw) || !raw.length || raw.length>36) throw new RangeError("reading-room request count exceeds allowance");
 const keys=new Set<string>();
 return raw.map(value=>{
  const item=object(value,["desk","branch","folder","id","cap"]);
  const desk=machineName(item.desk),branch=machineName(item.branch),folder=machineName(item.folder),id=machineName(item.id);
  const key=[desk,branch,folder,id].join(":");
  if(keys.has(key)) throw new RangeError("duplicate desk request");
  keys.add(key);
  return {desk,branch,folder,id,cap:unit(item.cap,1,budgetLimit,"per-request byte allowance")};
 });
}
export async function serveDesks(archive:Archive,raw:unknown,cutoff:number,budget:number,read:Replay){
 unit(cutoff,0,4_000_000_000,"reading room issue time");
 unit(budget,1,maximum,"reading room capacity");
 const requests=checks(raw);
 const accepted:{desk:string;file:Envelope}[]=[];
 const waiting:{request:Checkout;reason:string}[]=[];
 let actual=0;
 for(const item of requests){
  const cap=Math.min(budget-actual,item.cap);
  if(cap<=0){waiting.push({request:item,reason:"remaining reading room capacity is zero"});continue;}
  const file=await parcel(archive,{branch:item.branch,folder:item.folder,id:item.id,through:cutoff,budget:cap},read);
  if(!file.made){waiting.push({request:item,reason:file.cause});continue;}
  accepted.push({desk:item.desk,file:file.parcel});
  actual+=file.parcel.bytes;
 }
 const value={format:"FINDING-DESKS-1",cutoff,budget,actual,accepted,waiting};
 return {...value,stamp:digest(Buffer.from(JSON.stringify(value)))};
}
export function openDesk(raw:unknown,desk:string){
 machineName(desk);
 const packageRecord=object(raw,["format","cutoff","budget","actual","accepted","waiting","stamp"]);
 if(packageRecord.format!=="FINDING-DESKS-1" || !Array.isArray(packageRecord.accepted) ||
   !Array.isArray(packageRecord.waiting) || packageRecord.accepted.length+packageRecord.waiting.length>36){
  throw new RangeError("invalid reading room package");
 }
 const cutoff=unit(packageRecord.cutoff,0,4_000_000_000,"desk receipt observation time");
 const budget=unit(packageRecord.budget,1,maximum,"desk capacity allowance");
 const actual=unit(packageRecord.actual,0,budget,"desk proof bytes");
 const body={format:packageRecord.format,cutoff,budget,actual,accepted:packageRecord.accepted,waiting:packageRecord.waiting};
 if(packageRecord.stamp!==digest(Buffer.from(JSON.stringify(body)))) throw new RangeError("desk package stamp differs");
 const complete=[];
 const waiting=[];
 const unique=new Set<string>();
 let bytes=0;
 for(const parcel of packageRecord.accepted){
  const result=object(parcel,["desk","file"]);
  const name=machineName(result.desk);
  const record=verifyParcel(result.file);
  if(record.request.through!==cutoff) throw new RangeError("independent desk record uses a different cutoff");
  const {branch,folder,id}=record.request;
  const key=[name,branch,folder,id].join(":");
  if(unique.has(key)) throw new RangeError("desk item repeats");
  unique.add(key);
  bytes+=record.bytes;
  if(name===desk) complete.push(record);
 }
 if(bytes!==actual) throw new RangeError("desk package physical total is inconsistent");
 for(const item of packageRecord.waiting){
  const row=object(item,["request","reason"]);
  const [request]=checks([row.request]);
  if(typeof row.reason!=="string" || !row.reason) throw new TypeError("missing reason for hold");
  const key=[request.desk,request.branch,request.folder,request.id].join(":");
  if(unique.has(key)) throw new RangeError("desk request appears twice");
  unique.add(key);
  if(request.desk===desk) waiting.push({request,reason:row.reason});
 }
 const ranges=stable(complete.flatMap(row=>row.ranges));
 return {desk,cutoff,complete,waiting,physical:ranges.reduce((n,row)=>n+row.end-row.offset,0)};
}
