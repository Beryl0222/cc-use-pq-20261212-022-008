import {machineName,unit,digest} from "../xml/cursor.js";
import {keyOf,stable,type Archive,type Position,type Replay} from "../finding/files.js";
import {parcel,verifyParcel,budgetLimit} from "./portable.js";

type Location={source:Position;value:string};
type Further={from:Position;to:Position|undefined;reason:string};
export function movementReport(old:Archive,b:Archive,source:string,max:number){
 machineName(source);
 unit(max,1,1000,"displayable movement evidence count");
 const byDigest=new Map<string,Location[]>();
 function identity(entry:Archive["entries"][number]){
  return [entry.source.branch,entry.source.folder,JSON.stringify(entry.entry)].join("|");
 }
 for(const item of b.entries){
  const key=item.source.hash;
  const list=byDigest.get(key)??[];
  list.push({source:item.source,value:identity(item)});
  byDigest.set(key,list);
 }
 const reported:Further[]=[];
 let moved=0;
 let missing=0;
 for(const oldRow of old.entries){
  if(oldRow.source.source!==source) continue;
  const matches=(byDigest.get(oldRow.source.hash)??[]).filter(item=>item.value===identity(oldRow));
  const positions=stable(matches.map(row=>row.source));
  if(positions.length===1){
   const [next]=positions;
   if(keyOf(oldRow.source)===keyOf(next)) continue;
   moved++;
   if(reported.length<max) reported.push({from:oldRow.source,to:next,reason:"identical entry moved to a confirmed archive range"});
  }else{
   missing++;
   if(reported.length<max) reported.push({from:oldRow.source,to:undefined,reason:positions.length?
    "more than one current location may refer to the archived record":"no current entry has the same body and scope"});
  }
 }
 return {source,moved,unresolved:missing,details:reported,omitted:Math.max(0,moved+missing-reported.length)};
}

export async function reviseParcel(old:unknown,archive:Archive,at:number,cap:number,read:Replay){
 const previous=verifyParcel(old);
 unit(at,previous.request.through,4_000_000_000,"view date predates original receipt");
 unit(cap,1,budgetLimit,"view backfill budget");
 const chosen=await parcel(archive,{...previous.request,through:at,budget:cap},read);
 const verified=[];
 const unavailable=[];
 for(const before of previous.ranges){
  const value=await read(before);
  if(value && digest(value)===before.hash) verified.push(before);
  else unavailable.push(before);
 }
 if(!chosen.made) return {ready:false as const,previous:previous.result,reason:chosen.cause,verified,unavailable};
 const current=verifyParcel(chosen.parcel);
 const docs=new Set(verified.map(keyOf));
 const send=current.ranges.filter(item=>!docs.has(keyOf(item)));
 return {ready:true as const,previous:previous.result,current:current.result,verified,unavailable,
  merged:chosen.parcel,additionalBytes:send.reduce((n,row)=>n+row.end-row.offset,0),send};
}
