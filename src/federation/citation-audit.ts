import {machineName,digest,unit} from "../xml/cursor.js";
import {stable,keyOf,type Archive,type Position,type Replay} from "../finding/files.js";
import {Federation} from "./resolve.js";

type Candidate={branch:string;folder:string;id:string};
type Unit={request:Candidate;title:string|null;authorized:boolean;points:Position[];reason:string|null};
type Trace={from:number;until:number;state:Unit};

function lookup(index:Federation,request:Candidate):Unit {
 const result=index.connect(request,request.id,false);
 if(!result.available) return {request,title:null,authorized:false,points:result.issue.points,reason:result.issue.message};
 const {entry}=result;
 return {request,title:entry.piece.heading,authorized:true,
  points:stable([...entry.points,...result.routes.flatMap(row=>row.proof)]),reason:null};
}
function body(item:Candidate){
 return {branch:machineName(item.branch),folder:machineName(item.folder),id:machineName(item.id)};
}
function related(archive:Archive,ref:Candidate){
 const window=archive.entries.filter(row=>row.source.branch===ref.branch && row.source.folder===ref.folder);
 const aliases=new Set([ref.id]);
 const links=new Set<string>();
 let touched=true;
 while(touched && aliases.size<60){
  touched=false;
  for(const {entry} of window){
   if(entry.type==="alias"&&aliases.has(entry.local)&&!aliases.has(entry.id)){
    aliases.add(entry.id);touched=true;
    if(aliases.size===60)break;
   }
  }
 }
 for(const {entry} of window){
  if(entry.type==="link"&&aliases.has(entry.origin)) links.add(entry.target);
 }
 return window.filter(({entry})=>entry.type==="alias"?aliases.has(entry.local)||links.has(entry.local)
  :entry.type==="link"?aliases.has(entry.origin):aliases.has(entry.id)||links.has(entry.id));
}

export function citationHistory(archive:Archive,input:Candidate,from:number,until:number,limit:number){
 const ref=body(input);
 unit(from,0,3_999_999_999,"citation history opens");
 unit(until,from+1,4_000_000_000,"citation history closes");
 unit(limit,1,220,"citation history display capacity");
 const observed=related(archive,ref);
 const moments=new Set([from,until]);
 for(const {entry} of observed){
  if(from<entry.at && entry.at<until) moments.add(entry.at);
  if(moments.size>260) throw new RangeError("citation observations exceed the allowed history");
 }
 const time=[...moments].sort((a,b)=>a-b);
 const result:Trace[]=[];
 for(const [i,at] of time.slice(0,-1).entries()){
  const row=lookup(new Federation(archive,at),ref);
  const last=result.at(-1);
  if(last && JSON.stringify(last.state)===JSON.stringify(row)) last.until=time[i+1];
  else result.push({from:at,until:time[i+1],state:row});
 }
 const origins=stable(result.flatMap(item=>item.state.points));
 return {ref,from,until,result:result.slice(0,limit),omitted:Math.max(0,result.length-limit),
  uniquePhysical:origins.reduce((sum,row)=>sum+row.end-row.offset,0)};
}

export async function verifyCitations(archive:Archive,raw:Candidate[],cutoff:number,maximum:number,read:Replay){
 unit(raw.length,1,130,"citation checklist count");
 unit(maximum,1,3*1024*1024,"inspection proof allocation");
 const requests=raw.map(body);
 const requestKeys=requests.map(({branch,folder,id})=>[branch,folder,id].join(":"));
 if(new Set(requestKeys).size!==requests.length) throw new RangeError("citation checklist repeats a request");
 const domains=new Federation(archive,cutoff);
 const results=[];
 const registry=new Map<string,{exists:boolean;cause:string|null}>();
 let readBytes=0;
 let reused=0;
 for(const request of requests){
  const record=lookup(domains,request);
  const affected=[];
  let count=0;
  for(const range of record.points){
   const key=keyOf(range);
   const restored=registry.get(key);
   if(restored){
    reused++;
    if(!restored.exists) affected.push({range,cause:restored.cause});
    else count++;
    continue;
   }
   const span=range.end-range.offset;
   if(readBytes+span>maximum){
    affected.push({range,cause:"evidence beyond inspection budget"});
    continue;
   }
   readBytes+=span;
   const bytes=await read(range);
   if(!bytes || bytes.length!==span || digest(bytes)!==range.hash){
    registry.set(key,{exists:false,cause:"evidence cannot be read from its archival position"});
    affected.push({range,cause:"evidence cannot be read from its archival position"});
   }else{
    registry.set(key,{exists:true,cause:null});
    count++;
   }
  }
  results.push({request,title:record.title,available:record.authorized,
   canRecheck:record.authorized && affected.length===0 && count>0,affected,count,reason:record.reason});
 }
 return {cutoff,maximum,readBytes,reused,results};
}
