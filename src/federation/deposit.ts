import {randomUUID} from "node:crypto";
import {link,open,unlink} from "node:fs/promises";
import {basename,dirname,join,resolve} from "node:path";
import {readBounded,stable} from "../finding/files.js";
import {machineName,unit} from "../xml/cursor.js";
import {verifyParcel} from "./portable.js";

const bytesCap=5*1024*1024;
export async function storeParcel(path:string,parcel:unknown){
 const checked=verifyParcel(parcel);
 const encoded=Buffer.from(JSON.stringify(parcel)+"\n");
 unit(encoded.length,1,bytesCap,"saved receipt serialized allocation");
 const destination=resolve(path);
 const temporary=join(dirname(destination),"."+basename(destination)+"."+randomUUID()+".staged");
 const file=await open(temporary,"wx",0o600);
 try{
  try{
   await file.writeFile(encoded);
   await file.sync();
  }finally{await file.close();}
  await link(temporary,destination);
 }finally{await unlink(temporary);}
 return {destination,physical:checked.bytes,serialized:encoded.length,record:checked.result.entry.name};
}
export async function storedParcel(path:string){
 const data=await readBounded(path,bytesCap);
 const payload:unknown=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(data));
 return {payload,receipt:verifyParcel(payload)};
}
export async function archiveReceipts(files:string[],branch:string,max:number){
 unit(files.length,1,25,"historic scope receipt count");
 unit(max,1,300,"historic file detail limit");
 machineName(branch);
 const receipts=[];
 const warnings=[];
 for(const file of files){
  let recovered;
  try{recovered=await storedParcel(file);}
  catch(error){
   if(!(error instanceof Error)) throw error;
   warnings.push({file,issue:error.message});
   continue;
  }
  if(recovered.receipt.request.branch===branch) receipts.push({file,record:recovered.receipt});
 }
 receipts.sort((a,b)=>a.record.request.through-b.record.request.through || a.file.localeCompare(b.file,"en"));
 const material=stable(receipts.flatMap(item=>item.record.ranges));
 return {branch,entries:receipts.slice(0,max).map(({file,record})=>({file,id:record.result.entry.name,
  observed:record.request.through,physical:record.bytes,linked:record.result.related.length})),warnings,
  omitted:Math.max(receipts.length-max,0),materialBytes:material.reduce((n,row)=>n+row.end-row.offset,0)};
}
