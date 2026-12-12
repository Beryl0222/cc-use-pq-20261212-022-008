import {machineName,unit,digest} from "./cursor.js";
import {fromMemory,type Archive} from "../finding/files.js";
import {difference} from "../finding/accession.js";
import {searchArchive} from "../finding/search.js";

type Material={source:string;bytes:Buffer};
function bytesOf(value:Material[]){return value.reduce((count,row)=>count+row.bytes.length,0);}
export function compareFeeds(previous:Material[],newFiles:Material[],cutoff:number,cap:number){
 unit(cap,1,45*1024*1024,"archive comparison total bytes");
 const total=bytesOf(previous)+bytesOf(newFiles);
 unit(total,1,cap,"archive comparison exceeds combined allocation");
 const first=fromMemory(previous,1);
 const next=fromMemory(newFiles,16384);
 return {cutoff,total,finding:difference(first,next,cutoff,400)};
}

export function checkCompleteFeed(input:Material[],change:Material,query:string,cutoff:number,limit:number){
 machineName(change.source);
 unit(limit,1,32*1024*1024,"source group byte allowance");
 const before=fromMemory(input,47);
 if(!input.some(row=>row.source===change.source)) return {accepted:false as const,cause:"proposed source does not replace a catalog"};
 const replacements=input.map(item=>item.source===change.source?change:item);
 if(bytesOf(replacements)>limit) return {accepted:false as const,cause:"replacement group would exceed its byte allowance"};
 const after=fromMemory(replacements,1);
 const issues=after.issues.filter(row=>row.source===change.source);
 if(issues.length) return {accepted:false as const,cause:"proposed source has incomplete archival items",issues};
 return {accepted:true as const,source:change.source,sourceHash:digest(change.bytes),
  old:searchArchive(before,query,cutoff,220),fresh:searchArchive(after,query,cutoff,220),
  differences:difference(before,after,cutoff,400)};
}

export function browseSource(archive:Archive,source:string,max:number){
 machineName(source);
 unit(max,1,600,"source row display quota");
 const file=archive.catalogs.find(row=>row.source===source);
 if(!file) return {known:false as const,reason:"source is not included in this archive"};
 const retained=archive.entries.filter(row=>row.source.source===source);
 const partitions=new Map<string,{folder:string;branch:string;readable:number;publicCount:number}>();
 for(const {entry,source} of retained){
  const key=[source.branch,source.folder].join(":");
  const line=partitions.get(key)??{folder:source.folder,branch:source.branch,readable:0,publicCount:0};
  line.readable++;
  line.publicCount+=Number(entry.type!=="piece" || entry.access==="public");
  partitions.set(key,line);
 }
 const table=[...partitions.values()].sort((a,b)=>a.branch.localeCompare(b.branch,"en")||a.folder.localeCompare(b.folder,"en"));
 return {known:true as const,file,charges:table.slice(0,max),omitted:Math.max(0,table.length-max),
  issues:archive.issues.filter(row=>row.source===source).slice(0,max)};
}
