import {unit,machineName} from "./cursor.js";
import {readCatalogue} from "./catalog.js";
import {stable,type Archive} from "../finding/files.js";
import {Federation} from "../federation/resolve.js";

export function significantRanges(archive:Archive,source:string,from:number,end:number,limit:number){
 machineName(source);
 const file=archive.catalogs.find(row=>row.source===source);
 if(!file) return {known:false as const,reason:"source catalog does not exist"};
 unit(from,0,file.bytes-1,"first archive byte");
 unit(end,from+1,file.bytes,"final archive byte");
 unit(limit,1,500,"range report entries");
 const positions=archive.entries.filter(row=>row.source.source===source && row.source.offset<end && row.source.end>from)
  .slice(0,limit).map(({entry,source})=>({kind:entry.type,source,disclosed:entry.type!=="piece" || entry.access==="public"}));
 const issues=archive.issues.filter(row=>row.source===source && row.span.offset<end && row.span.end>from);
 return {known:true as const,source,from,end,positions,issues:issues.slice(0,limit),issueCount:issues.length,
  materialBytes:stable(positions.filter(row=>row.disclosed).map(row=>row.source)).reduce((n,row)=>n+row.end-row.offset,0)};
}

export function checkPartitions(source:string,bytes:Buffer,blocks:number[]){
 unit(blocks.length,1,12,"number of partition comparisons");
 const list=[...new Set(blocks)].map(block=>unit(block,1,65536,"archive block size"));
 const actual=readCatalogue(source,bytes,list[0]);
 const baseline=JSON.stringify(actual);
 const cases=[];
 for(const block of list){
  const checked=readCatalogue(source,bytes,block);
  const restored=JSON.stringify(checked);
  cases.push({block,aligned:restored===baseline,rows:checked.rows.length,issues:checked.notices.length});
 }
 return {source,bytes:bytes.length,cases,aligned:cases.every(item=>item.aligned)};
}

export function occupancy(archive:Archive,at:number,cap:number){
 unit(cap,1,380,"maximum branch summaries");
 const index=new Federation(archive,at);
 const branches=new Map<string,{public:number;held:number;folders:Set<string>;reported:number}>();
 for(const id of index.codes()){
  const [branch,folder,key]=id.split(":");
  const row=branches.get(branch)??{public:0,held:0,reported:0,folders:new Set()};
  row.folders.add(folder);
  const resolved=index.connect({branch,folder},key,false);
  if(!resolved.available) row.held++;
  else{
   row.public++;
   row.reported+=resolved.unresolved.length;
  }
  branches.set(branch,row);
 }
 const counts=[...branches].sort(([a],[b])=>a.localeCompare(b,"en")).map(([branch,row])=>({
  branch,public:row.public,held:row.held,folders:row.folders.size,relationshipsForReview:row.reported,
 }));
 return {at,branches:counts.slice(0,cap),omitted:Math.max(0,counts.length-cap),pieces:index.codes().length};
}
