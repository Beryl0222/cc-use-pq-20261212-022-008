import {machineName,unit} from "../xml/cursor.js";
import {stable,type Archive,type Position} from "../finding/files.js";
import type {Alias,Link,Piece} from "../finding/schema.js";
type From<T>={value:T;points:Position[]};
type Scope={branch:string;folder:string};
type Issue={source:string;code:string;message:string;points:Position[]};
type Result<T>={ok:true;value:T}|{ok:false;issue:Issue};

function index(scope:Scope){
 return [machineName(scope.branch),machineName(scope.folder)].join(":");
}
function grouped<T>(items:From<T>[]){
 const output=new Map<string,From<T>>();
 for(const row of items){
  const arbiter=JSON.stringify(row.value);
  const item=output.get(arbiter)??{value:row.value,points:[]};
  item.points.push(...row.points);
  output.set(arbiter,item);
 }
 return [...output.values()].map(row=>({...row,points:stable(row.points)}));
}
function add<T>(map:Map<string,From<T>[]>,key:string,value:T,source:Position){
 const previous=map.get(key)??[];
 previous.push({value,points:[source]});
 map.set(key,previous);
}
export function pieceName(branch:string,folder:string,id:string){
 return [index({branch,folder}),machineName(id)].join(":");
}

export class Federation {
 private readonly holdings=new Map<string,From<Piece>[]>();
 private readonly aliases=new Map<string,From<Alias>[]>();
 private readonly edges=new Map<string,From<Link>[]>();
 readonly cutoff:number;

 constructor(archive:Pick<Archive,"entries">,cutoff:number){
  this.cutoff=unit(cutoff,0,4_000_000_000,"invalid catalog cutoff");
  for(const row of archive.entries){
   if(row.entry.at>this.cutoff) continue;
   const scope=index(row.source);
   switch(row.entry.type){
    case "piece":add(this.holdings,scope+":"+row.entry.id,row.entry,row.source);break;
    case "alias":add(this.aliases,scope+":"+row.entry.local,row.entry,row.source);break;
    case "link":add(this.edges,scope,row.entry,row.source);break;
   }
  }
 }

 codes(){return [...this.holdings.keys()].sort((a,b)=>a.localeCompare(b,"en"));}
 folders(){return [...new Set(this.codes().map(row=>row.slice(0,row.lastIndexOf(":"))))].sort();}

 find(scope:Scope,id:string,allowRoom:boolean):Result<{piece:Piece;points:Position[];name:string}>{
  const name=index(scope), local=machineName(id);
  const seen=new Set<string>();
  const references:Position[]=[];
  const holding=(message:string)=>({ok:false as const,issue:{source:name,code:local,message,points:stable(references)}});
  let current=local;
  for(let hops=0;hops<32;hops++){
   if(seen.has(current)) return holding("catalog alias loops back on itself");
   seen.add(current);
   const full=name+":"+current;
   const pieces=grouped(this.holdings.get(full)??[]);
   const links=grouped(this.aliases.get(full)??[]);
   references.push(...pieces.flatMap(row=>row.points),...links.flatMap(row=>row.points));
   if(pieces.length>1 || (pieces.length && links.length)) return holding("catalog code refers to incompatible archival entries");
   if(pieces.length===1){
    const document=pieces[0].value;
    if(document.access==="room" && !allowRoom) return {ok:false,issue:{source:name,code:local,message:"in-room study only",points:[]}};
    return {ok:true,value:{piece:document,points:stable(references),name:full}};
   }
   if(links.length!==1) return holding(links.length?"alias has incompatible destinations":"archival item missing from this folder");
   current=links[0].value.id;
  }
  return holding("alias lookup reached its allowed length");
 }

 connect(scope:Scope,focus:string,allowRoom:boolean){
  const name=index(scope);
  const document=this.find(scope,focus,allowRoom);
  if(!document.ok) return {available:false as const,issue:document.issue};
  const routes=[];
  const notes=[];
  const processed=new Set<string>();
  for(const candidate of grouped(this.edges.get(name)??[])){
   if(candidate.value.origin!==focus && candidate.value.origin!==document.value.piece.id) continue;
   const near=this.find(scope,candidate.value.target,allowRoom);
   if(!near.ok){notes.push(near.issue);continue;}
   const id=near.value.name+":"+candidate.value.relationship;
   if(processed.has(id)) continue;
   processed.add(id);
   routes.push({name:near.value.name,role:candidate.value.relationship,heading:near.value.piece.heading,
    proof:stable([...candidate.points,...near.value.points])});
  }
  routes.sort((a,b)=>a.name.localeCompare(b.name,"en") || a.role.localeCompare(b.role,"en"));
  return {available:true as const,entry:document.value,routes,unresolved:notes};
 }
}
