import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,readdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {fromMemory,memoryProof} from "../src/finding/files.js";
import {parcel,revisit,verifyParcel} from "../src/federation/portable.js";
import {storeParcel,storedParcel,archiveReceipts} from "../src/federation/deposit.js";
import {serveDesks,openDesk} from "../src/federation/reading-room.js";
import {movementReport,reviseParcel} from "../src/federation/revisions.js";
import {collection} from "../examples/collection.js";
const request={branch:"NORTH",folder:"MAIN",id:"FORMER",through:40,budget:8192};

test("public finding aid issues and independently reconstructs reference and appendix",async()=>{
 const files=collection(), state=fromMemory(files,1);
 const product=await parcel(state,request,memoryProof(files));
 assert.ok(product.made);
 const result=verifyParcel(product.parcel);
 assert.equal(result.result.entry.name,"NORTH:MAIN:LETTER");
 assert.equal(result.result.entry.heading,"乡事第一卷");
 assert.equal(result.result.related[0].name,"NORTH:MAIN:ATTACH");
 assert.equal(result.result.related.length,1);
 assert.equal(result.ranges.length,4);
 assert.equal(result.bytes,result.ranges.reduce((sum,row)=>sum+row.end-row.offset,0));
 assert.ok(product.parcel.proofs.every(row=>!Buffer.from(row.data,"base64").toString().includes('access="room"')));
});

test("separate time and space constraints both matter to receipt issuance",async()=>{
 const files=collection(), state=fromMemory(files,9);
 const display=await parcel(state,request,memoryProof(files));
 assert.ok(display.made);
 const min=display.parcel.bytes;
 const enough=await parcel(state,{...request,budget:min},memoryProof(files));
 const little=await parcel(state,{...request,budget:min-1},memoryProof(files));
 const older=await parcel(state,{...request,through:14},memoryProof(files));
 assert.ok(enough.made && older.made);
 assert.equal(older.parcel.result.related.length,0);
 assert.ok(older.parcel.bytes<min);
 assert.ok(!little.made);
 assert.match(little.cause,/exceeds allowance/);
});

test("finding aid cannot disclose restricted work even if physical content can be read",async()=>{
 const files=collection(),state=fromMemory(files,3);
 const result=await parcel(state,{...request,id:"PRIVATE"},memoryProof(files));
 assert.ok(!result.made);
 assert.equal(result.cause,"in-room study only");
 assert.equal((await parcel(state,{...request,branch:"SOUTH"},memoryProof(files))).made,false);
 assert.equal((await parcel(state,{...request,folder:"WRONG"},memoryProof(files))).made,false);
});

test("a mutated receipt cannot validate a different locality, contents or byte count",async()=>{
 const files=collection(),state=fromMemory(files,1);
 const result=await parcel(state,request,memoryProof(files));
 assert.ok(result.made);
 const pack=result.parcel;
 assert.throws(()=>verifyParcel({...pack,stamp:"wrong"}),/digest/);
 const change={...pack,request:{...pack.request,branch:"SOUTH"}};
 assert.throws(()=>verifyParcel(change),/different holding/);
 const repeated={...pack,proofs:[pack.proofs[0],...pack.proofs.slice(0,-1)]};
 assert.throws(()=>verifyParcel(repeated),/invalid proof ranges/);
 const rewritten={...pack,result:{...pack.result,related:[]}};
 assert.throws(()=>verifyParcel(rewritten),/do not agree/);
 assert.throws(()=>verifyParcel({...pack,bytes:pack.bytes-1}),/invalid proof ranges/);
});

test("separate reading desks can verify different portions within the common cap",async()=>{
 const files=collection(),state=fromMemory(files,21),reader=memoryProof(files);
 const chosen=[{desk:"DESK-A",branch:"NORTH",folder:"MAIN",id:"FORMER",cap:8192},
  {desk:"DESK-B",branch:"SOUTH",folder:"MAIN",id:"LETTER",cap:8192}];
 const full=await serveDesks(state,chosen,40,16384,reader);
 assert.equal(full.accepted.length,2);
 const tight=await serveDesks(state,chosen,40,full.actual-1,reader);
 assert.equal(tight.accepted.length,1);
 assert.equal(tight.waiting.length,1);
 assert.equal(openDesk(tight,"DESK-A").complete[0].result.entry.name,"NORTH:MAIN:LETTER");
 assert.equal(openDesk(tight,"DESK-B").complete.length,0);
 assert.match(openDesk(tight,"DESK-B").waiting[0].reason,/allowance/);
 assert.throws(()=>openDesk({...full,actual:0},"DESK-A"),/stamp/);
});

test("move lookup preserves branch scope instead of locating by text alone",()=>{
 const files=collection(), data=fromMemory(files,1);
 const moved=files.map(item=>item.source==="NORTH-FILE"?{...item,source:"DEPOSIT"}:item);
 const recognized=movementReport(data,fromMemory(moved,2),"NORTH-FILE",10);
 assert.equal(recognized.moved,6);
 assert.equal(recognized.unresolved,0);
 assert.ok(recognized.details.every(row=>row.to?.source==="DEPOSIT"));
 const two=fromMemory([...files,{...files[0],source:"OTHER"}],4);
 const conflict=movementReport(data,two,"NORTH-FILE",10);
 assert.equal(conflict.moved,0);
 assert.equal(conflict.unresolved,6);
 assert.match(conflict.details[0].reason,/more than one/);
});

test("a verified old receipt has independent contents after original files are unavailable",async()=>{
 const files=collection(),state=fromMemory(files,1);
 const supplied=await parcel(state,request,memoryProof(files));
 assert.ok(supplied.made);
 const moved=files.map(row=>({...row,source:row.source+"-R"}));
 const output=await reviseParcel(supplied.parcel,fromMemory(moved,9),42,8192,memoryProof(moved));
 assert.ok(output.ready);
 assert.equal(output.verified.length,0);
 assert.equal(output.unavailable.length,supplied.parcel.proofs.length);
 assert.equal(output.previous.entry.heading,output.current.entry.heading);
 assert.equal(output.additionalBytes,supplied.parcel.bytes);
 const report=await revisit(supplied.parcel,memoryProof(moved));
 assert.equal(report.present,false);
 assert.equal(report.report.result.entry.name,"NORTH:MAIN:LETTER");
});

test("saving a finding aid twice preserves the archived original",async()=>{
 const files=collection(),state=fromMemory(files,1);
 const result=await parcel(state,request,memoryProof(files));
 const older=await parcel(state,{...request,through:14},memoryProof(files));
 assert.ok(result.made && older.made);
 const dir=await mkdtemp(join(tmpdir(),"readings-"));
 try{
  const before=join(dir,"before.json"),later=join(dir,"next.json"),invalid=join(dir,"bad.json");
  const summary=await storeParcel(later,result.parcel);
  await storeParcel(before,older.parcel);
  await assert.rejects(storeParcel(later,older.parcel),{code:"EEXIST"});
  assert.deepEqual((await readdir(dir)).sort(),["before.json","next.json"]);
  assert.equal(summary.physical,result.parcel.bytes);
  assert.equal(summary.record,"NORTH:MAIN:LETTER");
  assert.ok(summary.serialized>summary.physical);
  const loaded=await storedParcel(later);
  assert.equal(loaded.receipt.request.through,40);
  await writeFile(invalid,"[");
  const index=await archiveReceipts([later,invalid,before],"NORTH",2);
  assert.deepEqual(index.entries.map(row=>row.observed),[14,40]);
  assert.equal(index.warnings.length,1);
  assert.equal(index.materialBytes,result.parcel.bytes);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("a read failure produces a traceable refusal even if the query already found a result",async()=>{
 const files=collection(),state=fromMemory(files,1);
 const pattern=await parcel(state,request,memoryProof(files));
 assert.ok(pattern.made);
 const missing=pattern.parcel.proofs[1].source;
 const read=memoryProof(files);
 const current=await parcel(state,request,async row=>row.hash===missing.hash?null:read(row));
 assert.ok(!current.made);
 assert.equal(current.cause,"catalog record location cannot be read");
 assert.ok("source" in current);
 const audit=await revisit(pattern.parcel,async row=>row.hash===missing.hash?null:read(row));
 assert.deepEqual(audit.missing,[missing]);
 assert.equal(audit.present,false);
});

test("independent receipt replay remains byte stable across all admitted segment lengths",async()=>{
 const files=collection();
 const expected=await parcel(fromMemory(files,1),request,memoryProof(files));
 assert.ok(expected.made);
 for(const block of [2,3,4,7,16,89,65536]){
  const other=await parcel(fromMemory(files.toReversed(),block),request,memoryProof(files));
  assert.deepEqual(other,expected);
 }
 const canonical=verifyParcel(expected.parcel);
 const restored=JSON.parse(JSON.stringify(expected.parcel)) as unknown;
 assert.deepEqual(verifyParcel(restored),canonical);
 const invalid={...expected.parcel,proofs:[...expected.parcel.proofs].reverse()};
 assert.throws(()=>verifyParcel(invalid),/do not agree/);
});

test("one blocked desk leaves the genuinely independent public request available",async()=>{
 const file=collection(), index=fromMemory(file,3);
 const set=[{desk:"FIRST",branch:"NORTH",folder:"MAIN",id:"PRIVATE",cap:8192},
  {desk:"SECOND",branch:"SOUTH",folder:"MAIN",id:"LETTER",cap:8192}];
 const expected=await serveDesks(index,set,38,16384,memoryProof(file));
 assert.equal(expected.accepted.length,1);
 assert.equal(expected.waiting.length,1);
 assert.equal(expected.accepted[0].desk,"SECOND");
 const established=openDesk(expected,"SECOND");
 assert.equal(established.complete[0].result.entry.heading,"另一馆的信包");
 assert.ok(established.physical>0);
 assert.equal(established.waiting.length,0);
 assert.equal(openDesk(expected,"FIRST").complete.length,0);
});

test("deposited material from a subsequently missing catalog remains independently replayable",async()=>{
 const before=collection(), original=fromMemory(before,1);
 const chosen=await parcel(original,request,memoryProof(before));
 assert.ok(chosen.made);
 const survivors=before.slice(1), later=fromMemory(survivors,1);
 const after=await reviseParcel(chosen.parcel,later,43,8192,memoryProof(survivors));
 assert.ok(!after.ready);
 assert.match(after.reason,/missing/);
 assert.equal(after.unavailable.length,chosen.parcel.proofs.length);
 assert.equal(verifyParcel(chosen.parcel).result.entry.name,"NORTH:MAIN:LETTER");
});
