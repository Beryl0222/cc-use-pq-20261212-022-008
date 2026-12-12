import {open} from "node:fs/promises";
import {readCatalogue,type Catalogue,type Notice,type Origin} from "../xml/catalog.js";
import {digest,machineName,unit} from "../xml/cursor.js";

const sourceCap=14*1024*1024;
const limit=32*1024*1024;
export type Place={source:string;path:string};
type Memory={source:string;bytes:Buffer};
export type Position=Origin & {hash:string};
export type Archive={entries:{entry:Catalogue["rows"][number]["entry"];source:Position}[];
 issues:Notice[];catalogs:{source:string;rows:number;bytes:number;branches:string[]}[]};
export type Replay=(origin:Position)=>Promise<Buffer|null>;

function unique<T extends {source:string}>(values:T[]){
 unit(values.length,1,26,"archive group count");
 const keys=new Set<string>();
 for(const row of values){
  const source=machineName(row.source);
  if(keys.has(source)) throw new TypeError("archive source label repeats");
  keys.add(source);
 }
 return [...values].sort((a,b)=>a.source.localeCompare(b.source,"en"));
}
function leading(archive:Archive,bytes:Buffer,file:string,block:number){
 const result=readCatalogue(file,bytes,block);
 for(const row of result.rows){
  if(archive.entries.length>=48000) throw new RangeError("archive group row allowance exhausted");
  archive.entries.push({entry:row.entry,source:{...row.origin,hash:digest(bytes.subarray(row.origin.offset,row.origin.end))}});
 }
 archive.issues.push(...result.notices);
 archive.catalogs.push({source:file,rows:result.rows.length,bytes:result.bytes,branches:result.visited});
}
function empty():Archive { return {entries:[],issues:[],catalogs:[]}; }

export function fromMemory(list:Memory[],block:number) {
 const input=unique(list);
 unit(input.reduce((n,row)=>n+row.bytes.length,0),1,limit,"combined archive reader allowance");
 const archive=empty();
 for(const row of input) leading(archive,row.bytes,row.source,block);
 return archive;
}

export function memoryProof(list:Memory[]):Replay {
 const map=new Map(unique(list).map(row=>[row.source,row.bytes]));
 return async row=>{
  const bytes=map.get(row.source)?.subarray(row.offset,row.end);
  return bytes && bytes.length===row.end-row.offset && digest(bytes)===row.hash ? bytes : null;
 };
}

export async function readBounded(path:string,maximum:number) {
 const file=await open(path,"r");
 try {
  const state=await file.stat();
  if(!state.isFile() || state.size>maximum) throw new RangeError("archive file exceeds its allowed size");
  const buffer=Buffer.alloc(state.size+1);
  let offset=0;
  while(offset<buffer.length){
   const {bytesRead}=await file.read(buffer,offset,buffer.length-offset,offset);
   if(bytesRead===0) break;
   offset+=bytesRead;
  }
  const current=await file.stat();
  if(offset!==state.size || current.mtimeMs!==state.mtimeMs || current.ctimeMs!==state.ctimeMs) {
   throw new Error("archive changed during inspection");
  }
  return buffer.subarray(0,offset);
 }finally{await file.close();}
}

export function object(raw:unknown,keys:string[]){
 if(!raw || typeof raw!=="object" || Array.isArray(raw) || Object.keys(raw).length!==keys.length ||
    !keys.every(key=>Object.hasOwn(raw,key))) throw new TypeError("archive document has unexpected fields");
 return raw as Record<string,unknown>;
}

export async function parseManifest(path:string){
 const bytes=await readBounded(path,64*1024);
 const data:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes));
 if(!Array.isArray(data)) throw new TypeError("archive source list is not an array");
 return unique(data.map(row=>{
  const file=object(row,["source","path"]);
  if(typeof file.path!=="string" || !file.path || file.path.includes("\0")) throw new TypeError("invalid archive source path");
  return {source:machineName(file.source),path:file.path};
 }));
}

export async function ingest(inputs:Place[],block:number){
 const catalog=empty();
 const archived=new Map<string,string>();
 let total=0;
 for(const row of unique(inputs)){
  const contents=await readBounded(row.path,sourceCap);
  total+=contents.length;
  unit(total,1,limit,"combined archive reader allowance");
  leading(catalog,contents,row.source,block);
  archived.set(row.source,row.path);
 }
 const verify:Replay=async position=>{
  const path=archived.get(position.source);
  const span=position.end-position.offset;
  if(!path || !Number.isSafeInteger(span) || !Number.isSafeInteger(position.offset) || position.offset<0 ||
     span<1 || span>12*1024 || position.end>sourceCap) return null;
  const file=await open(path,"r");
  try {
   const bytes=Buffer.alloc(span);
   let next=0;
   while(next<span){
    const {bytesRead}=await file.read(bytes,next,span-next,position.offset+next);
    if(!bytesRead) return null;
    next+=bytesRead;
   }
   return digest(bytes)===position.hash ? bytes : null;
  }finally{await file.close();}
 };
 return {catalog,verify};
}

export function keyOf(item:Position){
 return [item.source,item.branch,item.folder,item.offset,item.end,item.hash].join(":");
}

export function stable(items:Iterable<Position>){
 const found=new Map<string,Position>();
 for(const item of items) found.set(keyOf(item),item);
 return [...found.values()].sort((a,b)=>a.source.localeCompare(b.source,"en") || a.offset-b.offset ||
   a.end-b.end || a.branch.localeCompare(b.branch,"en") || a.folder.localeCompare(b.folder,"en") || a.hash.localeCompare(b.hash,"en"));
}
