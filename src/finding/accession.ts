import {machineName,unit} from "../xml/cursor.js";
import {keyOf,stable,type Archive,type Position} from "./files.js";
import {Federation} from "../federation/resolve.js";

type Found=Extract<ReturnType<Federation["connect"]>,{available:true}>;
type Ref={code:string;branch:string;folder:string};
type Item={ref:Ref;state:"public"|"on-hold";heading:string|null;links:string[];reason:string|null;proof:Position[]};

function mapResult(ref:Ref,value:ReturnType<Federation["connect"]>):Item{
 if(!value.available) return {ref,state:"on-hold",heading:null,links:[],reason:value.issue.message,proof:value.issue.points};
 return {ref,state:"public",heading:value.entry.piece.heading,links:value.routes.map(row=>row.name+":"+row.role),reason:null,
  proof:stable([...value.entry.points,...value.routes.flatMap(row=>row.proof)])};
}

function reference(item:string):Ref{
 const [branch,folder,code]=item.split(":");
 return {branch,folder,code};
}

function stableItems(rows:Item[]){
 return [...rows].sort((a,b)=>a.ref.branch.localeCompare(b.ref.branch,"en") ||
   a.ref.folder.localeCompare(b.ref.folder,"en") || a.ref.code.localeCompare(b.ref.code,"en"));
}

export function sourceDetails(archive:Archive,source:string,at:number,max:number){
 machineName(source);
 unit(max,1,450,"catalog range display limit");
 const result=archive.catalogs.find(row=>row.source===source);
 const occurrences=archive.entries.filter(row=>row.source.source===source && row.entry.at<=at);
 const ledger=new Federation(archive,at);
 const points=stable(occurrences.map(row=>row.source));
 const relevant=stableItems(occurrences.flatMap(({entry,source})=>{
  if(entry.type==="link") return [];
  const code=entry.type==="piece"?entry.id:entry.local;
  const target={branch:source.branch,folder:source.folder,code};
  return [mapResult(target,ledger.connect(target,code,false))];
 }));
 const seen=new Set<string>();
 const actual=relevant.filter(row=>{
  const key=[row.ref.branch,row.ref.folder,row.ref.code].join(":");
  if(seen.has(key)) return false;
  seen.add(key);
  return true;
 });
 const pending=archive.issues.filter(row=>row.source===source);
 return {source,bytes:result?.bytes??0,branches:result?.branches??[],at,observed:actual.slice(0,max),
  distinct:actual.length,issues:pending.slice(0,max),issueCount:pending.length,physical:points.reduce((n,row)=>n+row.end-row.offset,0)};
}

export function missingCatalog(archive:Archive,source:string,at:number,maximum:number){
 machineName(source);
 unit(maximum,1,350,"catalog impact count");
 if(!archive.catalogs.some(file=>file.source===source)) return {seen:false as const,cause:"catalog file is not indexed"};
 const history=new Federation(archive,at);
 const revised=new Federation({entries:archive.entries.filter(row=>row.source.source!==source)},at);
 const details=[];
 for(const id of history.codes()){
  const ref=reference(id);
  const past=mapResult(ref,history.connect(ref,ref.code,false));
  const actual=mapResult(ref,revised.connect(ref,ref.code,false));
  if(JSON.stringify([actual.state,actual.heading,actual.links])===JSON.stringify([past.state,past.heading,past.links])) continue;
  const proof=stable([...past.proof,...actual.proof]);
  details.push({ref,before:past.state,after:actual.state,oldLinks:past.links,newLinks:actual.links,
   heading:actual.heading,reason:actual.reason,physical:proof.reduce((n,row)=>n+row.end-row.offset,0)});
 }
 return {seen:true as const,source,at,details:details.slice(0,maximum),omitted:Math.max(0,details.length-maximum)};
}

function compareResult(a:ReturnType<Federation["connect"]>,b:ReturnType<Federation["connect"]>){
 if(a.available && b.available){
  const lhs=[a.entry.piece.heading,a.entry.piece.category,a.entry.piece.owner,a.routes.map(row=>[row.name,row.role,row.heading])];
  const rhs=[b.entry.piece.heading,b.entry.piece.category,b.entry.piece.owner,b.routes.map(row=>[row.name,row.role,row.heading])];
  return JSON.stringify(lhs)!==JSON.stringify(rhs);
 }
 return a.available!==b.available || (!a.available && !b.available && a.issue.message!==b.issue.message);
}
function evidence(value:ReturnType<Federation["connect"]>){
 return value.available?stable([...value.entry.points,...value.routes.flatMap(row=>row.proof)]):[];
}
function divide(past:Position[],fresh:Position[]){
 const old=new Set(past.map(keyOf));
 const now=new Set(fresh.map(keyOf));
 return {existing:fresh.filter(row=>old.has(keyOf(row))),gone:past.filter(row=>!now.has(keyOf(row))),
  newRanges:fresh.filter(row=>!old.has(keyOf(row)))};
}
export function difference(a:Archive,b:Archive,at:number,maximum:number){
 unit(maximum,1,400,"archive change detail count");
 const old=new Federation(a,at);
 const next=new Federation(b,at);
 const names=[...new Set([...old.codes(),...next.codes()])].sort();
 const findings=[];
 let changed=0;
 for(const id of names){
  const ref=reference(id);
  const left=old.connect(ref,ref.code,false),right=next.connect(ref,ref.code,false);
  const isDifferent=compareResult(left,right);
  const ranges=divide(evidence(left),evidence(right));
  if(!isDifferent && !ranges.gone.length && !ranges.newRanges.length) continue;
  changed++;
  if(findings.length===maximum) continue;
  findings.push({ref,different:isDifferent,initial:mapResult(ref,left),current:mapResult(ref,right),ranges});
 }
 return {at,names:names.length,changed,findings,others:Math.max(0,changed-maximum),
  priorIssues:a.issues.length,newIssues:b.issues.length};
}

export function publicGraph(archive:Archive,branch:string,folder:string,id:string,at:number,cap:number){
 unit(cap,1,150,"connected archival work disclosure");
 const ledger=new Federation(archive,at);
 const initial=ledger.connect({branch,folder},id,false);
 if(!initial.available) return {available:false as const,cause:initial.issue.message};
 const inputs:Found[]=[initial];
 const known=new Set([initial.entry.name]);
 const routes=[];
 let extra=0;
 for(let i=0;i<inputs.length;i++){
  const current=inputs[i];
  for(const link of current.routes){
   if(routes.length<cap*3) routes.push({from:current.entry.name,to:link.name,role:link.role});
   if(known.has(link.name)) continue;
   known.add(link.name);
   if(inputs.length===cap){extra++;continue;}
   const ref=reference(link.name);
   const next=ledger.connect(ref,ref.code,false);
   if(next.available) inputs.push(next);
  }
 }
 const nodes=inputs.map(value=>({name:value.entry.name,heading:value.entry.piece.heading,category:value.entry.piece.category,
  heldLinks:value.unresolved.length}));
 const evidence=stable(inputs.flatMap(value=>[...value.entry.points,...value.routes.flatMap(row=>row.proof)]));
 return {available:true as const,base:initial.entry.name,nodes,routes,extra,physical:evidence.reduce((n,row)=>n+row.end-row.offset,0)};
}
