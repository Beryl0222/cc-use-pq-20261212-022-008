import {machineName,unit,digest} from "../xml/cursor.js";
import {stable,keyOf,object,type Archive,type Position,type Replay} from "./files.js";
import {Federation} from "../federation/resolve.js";

type Label={branch:string;folder:string;id:string};
type RecordDetail={name:string;heading:string;connections:{name:string;title:string;role:string}[];proof:Position[]};
type Details={allowed:true;row:RecordDetail}|{allowed:false;reason:string};

function labels(raw:unknown){
 if(!Array.isArray(raw) || !raw.length || raw.length>120) throw new RangeError("exhibition lookup list outside capacity");
 const names=new Set<string>();
 return raw.map(value=>{
  const row=object(value,["branch","folder","id"]);
  const key={branch:machineName(row.branch),folder:machineName(row.folder),id:machineName(row.id)};
  const name=[key.branch,key.folder,key.id].join(":");
  if(names.has(name)) throw new RangeError("same holding was requested more than once");
  names.add(name);
  return key;
 });
}
function facts(store:Federation,id:Label):Details{
 const result=store.connect(id,id.id,false);
 if(!result.available) return {allowed:false,reason:result.issue.message};
 const proof=stable([...result.entry.points,...result.routes.flatMap(row=>row.proof)]);
 const connections=result.routes.map(row=>({name:row.name,title:row.heading,role:row.role}));
 return {allowed:true,row:{name:result.entry.name,heading:result.entry.piece.heading,connections,proof}};
}

export async function exhibits(archive:Archive,input:unknown,at:number,maximum:number,read:Replay){
 unit(maximum,1,3*1024*1024,"exhibition material allowance");
 const candidates=labels(input);
 const ledger=new Federation(archive,at);
 const included=[];
 const out=[];
 const exported=new Map<string,Position>();
 const checked=new Map<string,boolean>();
 let used=0;
 for(const id of candidates){
  const item=facts(ledger,id);
  if(!item.allowed){out.push({id,reason:item.reason});continue;}
  const required=item.row.proof.filter(row=>!exported.has(keyOf(row)));
  const extra=required.reduce((n,row)=>n+row.end-row.offset,0);
  if(used+extra>maximum){
   out.push({id,reason:"necessary exhibit evidence exceeds the shared allowance",bytes:extra});
   continue;
  }
  let issue=null;
  for(const row of required){
   const key=keyOf(row);
   let observed=checked.get(key);
   if(observed===undefined){
    const bytes=await read(row);
    observed=Boolean(bytes && bytes.length===row.end-row.offset && digest(bytes)===row.hash);
    checked.set(key,observed);
   }
   if(!observed){issue=row;break;}
  }
  if(issue){out.push({id,reason:"cannot recover exhibit evidence",issue});continue;}
  for(const point of required) exported.set(keyOf(point),point);
  included.push({id,actual:item.row.name,heading:item.row.heading,connections:item.row.connections,extra});
  used+=extra;
 }
 return {at,allowed:maximum,used,included,out,evidence:stable(exported.values())};
}

export function exhibitWindow(archive:Archive,input:unknown,from:number,to:number){
 unit(from,0,4_000_000_000,"exhibit opening minute");
 unit(to,from,4_000_000_000,"exhibit closing minute");
 const changes=[];
 const candidates=labels(input);
 const a=new Federation(archive,from),b=new Federation(archive,to);
 for(const id of candidates){
  const first=facts(a,id),last=facts(b,id);
  if(!first.allowed && !last.allowed && first.reason===last.reason) continue;
  const details=(item:Details)=>item.allowed?{name:item.row.name,heading:item.row.heading,connections:item.row.connections}:null;
  const before=details(first),after=details(last);
  if(JSON.stringify(before)===JSON.stringify(after)) continue;
  const proof=stable([...(first.allowed?first.row.proof:[]),...(last.allowed?last.row.proof:[])]);
  changes.push({id,before,after,proof,bytes:proof.reduce((n,item)=>n+item.end-item.offset,0)});
 }
 return {from,to,planning:candidates.length,changes};
}
