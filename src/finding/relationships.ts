import {machineName,unit} from "../xml/cursor.js";
import {stable,type Archive,type Position} from "./files.js";
import {Federation} from "../federation/resolve.js";

type Identity={branch:string;folder:string;local:string};
type Finding={identity:Identity;linked:string|null;issue:string|null;ranges:Position[]};

function target(id:string){
 const [branch,folder,local]=id.split(":");
 return {branch,folder,local};
}
function compare(a:Identity,b:Identity){
 return a.branch.localeCompare(b.branch,"en") || a.folder.localeCompare(b.folder,"en") || a.local.localeCompare(b.local,"en");
}
function regular(archive:Archive,branch:string,until:number){
 const found=new Map<string,Identity>();
 for(const {entry,source} of archive.entries){
  if(entry.type!=="alias" || source.branch!==branch || entry.at>until) continue;
  found.set([source.branch,source.folder,entry.local].join(":"),{branch:source.branch,folder:source.folder,local:entry.local});
 }
 return [...found.values()].sort(compare);
}
function choice(index:Federation,identity:Identity):Finding{
 const current=index.find(identity,identity.local,false);
 return current.ok
  ? {identity,linked:current.value.name,issue:null,ranges:current.value.points}
  : {identity,linked:null,issue:current.issue.message,ranges:current.issue.points};
}
export function historyOfAliases(archive:Archive,branch:string,from:number,to:number,max:number){
 machineName(branch);
 unit(from,0,4_000_000_000,"alias history first minute");
 unit(to,from,4_000_000_000,"alias history last minute");
 unit(max,1,350,"alias details shown count");
 const a=new Federation(archive,from);
 const b=new Federation(archive,to);
 const names=regular(archive,branch,to);
 const results=[];
 let changes=0;
 for(const identity of names){
  const before=choice(a,identity),actual=choice(b,identity);
  if(before.linked===actual.linked && before.issue===actual.issue) continue;
  changes++;
  if(results.length===max) continue;
  const physical=stable([...before.ranges,...actual.ranges]);
  results.push({identity,before:before.linked,actual:actual.linked,oldIssue:before.issue,newIssue:actual.issue,
   locations:physical,bytes:physical.reduce((sum,row)=>sum+row.end-row.offset,0)});
 }
 return {branch,first:from,last:to,known:names.length,changes,results,passed:Math.max(0,changes-max)};
}

export function incoming(archive:Archive,branch:string,folder:string,id:string,at:number,cap:number){
 machineName(branch);machineName(folder);machineName(id);
 unit(cap,1,250,"relationship result count");
 const index=new Federation(archive,at);
 const destination=index.find({branch,folder},id,false);
 if(!destination.ok) return {known:false as const,issue:destination.issue};
 const expected=destination.value.name;
 const subset=index.codes().filter(row=>row.startsWith(branch+":"+folder+":"));
 const references=[];
 let total=0;
 for(const name of subset){
  const ref=target(name);
  const item=index.connect(ref,ref.local,false);
  if(!item.available) continue;
  for(const row of item.routes){
   if(row.name!==expected) continue;
   total++;
   if(references.length===cap) continue;
   references.push({incoming:item.entry.name,heading:item.entry.piece.heading,relation:row.role,
    evidence:stable([...item.entry.points,...row.proof])});
  }
 }
 return {known:true as const,target:expected,references,total,omitted:Math.max(total-cap,0)};
}

export function compareBranches(archive:Archive,left:string,right:string,at:number,max:number){
 machineName(left);machineName(right);
 if(left===right) throw new RangeError("choose two distinct branches");
 unit(max,1,170,"maximum branch comparison");
 const index=new Federation(archive,at);
 const groups=new Map<string,Identity[]>();
 for(const identity of index.codes().map(target)){
  if(identity.branch!==left && identity.branch!==right) continue;
  const arr=groups.get(identity.local)??[];
  arr.push(identity);
  groups.set(identity.local,arr);
 }
 const compare=[];
 let paired=0;
 for(const [local,items] of [...groups].sort(([a],[b])=>a.localeCompare(b,"en"))){
  if(!items.some(row=>row.branch===left) || !items.some(row=>row.branch===right)) continue;
  paired++;
  if(compare.length>=max) continue;
  const visible=[];
  const hidden=[];
  for(const row of items.sort(compareIdentity)){
   const value=index.find(row,row.local,false);
   if(value.ok) visible.push({branch:row.branch,folder:row.folder,title:value.value.piece.heading,points:value.value.points});
   else hidden.push({branch:row.branch,folder:row.folder,cause:value.issue.message});
  }
  compare.push({local,visible,hidden});
 }
 return {left,right,at,groups:compare,count:paired,omitted:Math.max(0,paired-max)};
}
const compareIdentity=compare;
