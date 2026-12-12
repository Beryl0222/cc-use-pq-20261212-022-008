import {machineName,unit} from "../xml/cursor.js";
import {Federation} from "../federation/resolve.js";
import {stable,type Archive,type Position} from "./files.js";

function searchTerms(raw:string) {
 const full=raw.normalize("NFKC").trim().toLocaleLowerCase("zh-CN");
 if(!full || Buffer.byteLength(full)>256 || /[\p{Cc}\p{Cs}]/u.test(full)) throw new TypeError("invalid search text");
 const words=full.split(/[\p{White_Space}\p{Punctuation}]+/u).filter(Boolean);
 if(!words.length || words.length>12) throw new RangeError("lookup term allowance exceeded");
 return [...new Set(words)];
}
function scope(raw:string) {
 const [branch,folder,id]=raw.split(":");
 return {branch,folder,id};
}
type Hit={name:string;heading:string;category:string;proof:Position[];score:number};

export function searchArchive(archive:Archive,query:string,at:number,limit:number,branch?:string){
 const words=searchTerms(query);
 unit(limit,1,220,"search result allowance");
 if(branch) machineName(branch);
 const store=new Federation(archive,at);
 const results:Hit[]=[];
 let checked=0;
 for(const name of store.codes()){
  const region=scope(name);
  if(branch && branch!==region.branch) continue;
  const match=store.find(region,region.id,false);
  if(!match.ok) continue;
  checked++;
  const value=match.value.piece;
  const normalized=value.heading.normalize("NFKC").toLocaleLowerCase("zh-CN");
  if(!words.every(word=>normalized.includes(word))) continue;
  const score=words.reduce((n,word)=>n+(normalized.startsWith(word)?2:1),0);
  results.push({name:match.value.name,heading:value.heading,category:value.category,proof:match.value.points,score});
 }
 results.sort((a,b)=>b.score-a.score || a.name.localeCompare(b.name,"en"));
 const ranges=stable(results.slice(0,limit).flatMap(row=>row.proof));
 return {at,branch:branch??null,checked,total:results.length,results:results.slice(0,limit),
  proofBytes:ranges.reduce((n,row)=>n+row.end-row.offset,0)};
}

export function foldersAt(archive:Archive,at:number,cap:number){
 unit(cap,1,300,"folder display allowance");
 const store=new Federation(archive,at);
 const rows=new Map<string,{scope:string;visible:number;privateOrDisputed:number;points:Position[]}>();
 for(const name of store.codes()){
  const node=scope(name);
  const key=node.branch+":"+node.folder;
  const cell=rows.get(key)??{scope:key,visible:0,privateOrDisputed:0,points:[]};
  const result=store.find(node,node.id,false);
  if(result.ok){cell.visible++;cell.points.push(...result.value.points);}
  else cell.privateOrDisputed++;
  rows.set(key,cell);
 }
 const result=[...rows.values()].sort((a,b)=>a.scope.localeCompare(b.scope,"en"));
 return {at,count:result.length,folders:result.slice(0,cap).map(({points,...row})=>{
  const sources=stable(points);
  return {...row,bytes:sources.reduce((n,item)=>n+item.end-item.offset,0),origins:[...new Set(sources.map(item=>item.source))]};
 }),missing:Math.max(0,result.length-cap),unreadable:archive.issues.length};
}

export function findHolding(archive:Archive,branch:string,folder:string,code:string,at:number) {
 const index=new Federation(archive,at);
 return index.connect({branch,folder},code,false);
}

export function surveyChanges(archive:Archive,branch:string,folder:string,start:number,end:number,cap:number){
 machineName(branch);machineName(folder);
 unit(start,0,4_000_000_000,"initial observation cutoff");
 unit(end,start,4_000_000_000,"second observation cutoff");
 unit(cap,1,300,"changed holding display limit");
 const first=new Federation(archive,start);
 const final=new Federation(archive,end);
 const prefix=branch+":"+folder+":";
 const list=[...new Set([...first.codes(),...final.codes()])].filter(item=>item.startsWith(prefix)).sort();
 const changes=[];
 for(const full of list){
  const {id}=scope(full);
  const a=first.connect({branch,folder},id,false),b=final.connect({branch,folder},id,false);
  const previous=a.available?[a.entry.piece.heading,...a.routes.map(row=>row.name+":"+row.role)]:null;
  const current=b.available?[b.entry.piece.heading,...b.routes.map(row=>row.name+":"+row.role)]:null;
  if(JSON.stringify(previous)===JSON.stringify(current)) continue;
  const previousProof=a.available?stable([...a.entry.points,...a.routes.flatMap(row=>row.proof)]):[];
  const currentProof=b.available?stable([...b.entry.points,...b.routes.flatMap(row=>row.proof)]):[];
  changes.push({id,previous,current,previousProof,currentProof});
 }
 return {branch,folder,start,end,details:changes.slice(0,cap),more:Math.max(0,changes.length-cap)};
}
