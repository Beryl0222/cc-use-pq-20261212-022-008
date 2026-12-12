import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {digest,Cursor,type Signal} from "../src/xml/cursor.js";
import {CatalogReader,readCatalogue} from "../src/xml/catalog.js";
import {checkPartitions,significantRanges,occupancy} from "../src/xml/analysis.js";
import {browseSource} from "../src/xml/consistency.js";
import {ingest,fromMemory,parseManifest,readBounded,memoryProof} from "../src/finding/files.js";
import {collection,branch,folder,piece,xml} from "../examples/collection.js";

test("byte, very small and whole blocks observe exactly the same token facts",()=>{
 const source=collection()[0];
 const one=readCatalogue(source.source,source.bytes,1);
 for(const size of [2,3,5,19,256,65536]){
  assert.deepEqual(readCatalogue(source.source,source.bytes,size),one);
 }
 assert.equal(one.rows.length,6);
 assert.equal(one.notices.length,0);
 assert.deepEqual(one.visited,["NORTH"]);
 assert.equal(one.rows[0].origin.branch,"NORTH");
 assert.equal(one.rows[0].origin.folder,"MAIN");
});

test("scanner emits exact offsets across attributes, character entities and multibyte content",()=>{
 const bytes=Buffer.from('<heading mark="A>B">档&amp;案&#x5b57;&#33;</heading>');
 const collect=(steps:number[])=>{
  const seen:Signal[]=[];
  const cursor=new Cursor(100,signal=>seen.push(signal));
  let offset=0;
  while(offset<bytes.length){
   const step=steps[offset%steps.length];
   cursor.push(bytes.subarray(offset,offset+step));
   offset+=step;
  }
  cursor.end();
  return seen;
 };
 const one=collect([1]);
 assert.deepEqual(collect([5,1,2,34]),one);
 const [a,b,c]=one;
 assert.ok(a.kind==="token" && a.token.kind==="open");
 assert.equal(a.token.attributes.get("mark"),"A>B");
 assert.ok(b.kind==="token" && b.token.kind==="text");
 assert.equal(b.token.value,"档&案字!");
 assert.ok(c.kind==="token" && c.token.kind==="close");
 assert.equal(c.token.span.end,bytes.length);
});

test("wrong close marker preserves already closed archive entries",()=>{
 const a=piece("LETTER","完整信件");
 const bad=Buffer.from('<directory><branch code="NORTH"><folder code="MAIN">'+a+'<piece></folder></branch></directory>');
 const report=readCatalogue("SOURCE",bad,1);
 assert.equal(report.rows.length,1);
 assert.equal(report.rows[0].entry.type,"piece");
 assert.equal(report.notices.length,1);
 assert.match(report.notices[0].reason,/does not match/);
 assert.deepEqual(readCatalogue("SOURCE",bad,29),report);
});

test("half a UTF-8 character and half a tag retain the legitimate prefix",()=>{
 const prefix=Buffer.from('<directory><branch code="NORTH"><folder code="MAIN">'+piece("KNOWN","完整页"));
 const bad=Buffer.concat([prefix,Buffer.from("<piece id=\"HALF"),Buffer.from("半").subarray(0,2)]);
 const stream=readCatalogue("SOURCE",bad,1);
 assert.equal(stream.rows.length,1);
 assert.equal(stream.notices.length,1);
 assert.equal(stream.notices[0].span.offset,prefix.length);
 assert.match(stream.notices[0].reason,/inside a tag/);
 assert.deepEqual(readCatalogue("SOURCE",bad,19),stream);
});

test("unknown balanced entries are recorded as incident and later siblings remain visible",()=>{
 const document=xml("DRAFT",branch("NORTH",folder("MAIN",piece("LETTER","原资料"),
  '<arbitrary invalid="x"/>',piece("AFTER","后续页"))));
 const data=readCatalogue(document.source,document.bytes,7);
 assert.equal(data.rows.length,2);
 assert.equal(data.notices.length,1);
 assert.match(data.notices[0].reason,/unknown folder/);
 assert.equal(data.rows.at(-1)?.entry.type,"piece");
});

test("only exact hierarchy supports public entries",()=>{
 const source=xml("DRAFT",branch("NORTH",folder("MAIN",piece("LETTER","旧页"),
  '<piece id="BAD" category="wrong" at="3" owner="CITY" access="public"><heading>不可识别</heading></piece>',
  piece("AFTER","合法后页"))));
 const result=readCatalogue(source.source,source.bytes,2);
 assert.equal(result.rows.length,2);
 assert.equal(result.notices.length,1);
 assert.match(result.notices[0].reason,/invalid archival piece/);
 assert.ok(result.notices[0].span.end>result.notices[0].span.offset);
});

test("invalid multi-byte text is isolated with an exact byte position",()=>{
 const source=collection()[0];
 const document=Buffer.from(source.bytes);
 const marker=document.indexOf(Buffer.from("同卷领条"));
 document[marker]=0xff;
 const data=readCatalogue(source.source,document,1);
 assert.equal(data.rows.length,1);
 assert.equal(data.notices.length,1);
 assert.match(data.notices[0].reason,/encoded data/);
 assert.ok(data.notices[0].span.offset<=marker);
 assert.ok(data.notices[0].span.end>marker);
 assert.deepEqual(readCatalogue(source.source,document,65536),data);
});

test("buffer token allowance and malformed numeric reference both have controlled outcomes",()=>{
 const source=xml("SOURCE",branch("NORTH",folder("MAIN",piece("FULL","y".repeat(64*1024+1)))));
 const large=readCatalogue(source.source,source.bytes,1);
 assert.match(large.notices[0].reason,/memory allowance/);
 assert.equal(large.rows.length,0);
 const bad=xml("SOURCE",branch("NORTH",folder("MAIN",piece("FULL","&#xD800;"))));
 const short=readCatalogue(bad.source,bad.bytes,23);
 assert.equal(short.rows.length,0);
 assert.match(short.notices[0].reason,/character reference/);
});

test("stream reports bounded depth without discarding previously committed records",()=>{
 const contract=xml("SOURCE",branch("NORTH",folder("MAIN",piece("OLD","可读页"),
  '<piece id="LATER"><heading><unknown>意外层级</unknown></heading></piece>')));
 const reader=new CatalogReader(contract.source);
 for(const octet of contract.bytes) reader.push(Uint8Array.of(octet));
 const result=reader.end();
 assert.equal(result.rows.length,1);
 assert.match(result.notices[0].reason,/nesting is too deep/);
 assert.ok(result.notices[0].span.offset>result.rows[0].origin.end);
});

test("archive group inspects existing paths and returns only authentic physical bytes",async()=>{
 const dir=await mkdtemp(join(tmpdir(),"finding-files-"));
 try{
  const data=collection();
  const first=join(dir,"first.xml"),second=join(dir,"second.xml"),index=join(dir,"manifest.json");
  await writeFile(first,data[0].bytes);
  await writeFile(second,data[1].bytes);
  const lines=[{source:data[1].source,path:second},{source:data[0].source,path:first}];
  await writeFile(index,JSON.stringify(lines));
  const manifest=await parseManifest(index);
  const original=await ingest(manifest,1);
  assert.deepEqual(original.catalog,fromMemory(data,7));
  const evidence=original.catalog.entries[0].source;
  const value=await original.verify(evidence);
  assert.ok(value && digest(value)===evidence.hash);
  assert.match(value.toString(),/LETTER/);
  await writeFile(first,Buffer.alloc(data[0].bytes.length));
  assert.equal(await original.verify(evidence),null);
  await assert.rejects(readBounded(second,data[1].bytes.length-1),/allowed size/);
  await writeFile(index,JSON.stringify([lines[0],lines[0]]));
  await assert.rejects(parseManifest(index),/source label repeats/);
 }finally{await rm(dir,{recursive:true,force:true});}
});

test("archive source report preserves coordinates and partitions in a mixed group",async()=>{
 const data=collection();
 const combined=fromMemory(data,3);
 const part=checkPartitions(data[0].source,data[0].bytes,[1,2,8,63]);
 assert.equal(part.aligned,true);
 assert.equal(part.cases[0].rows,6);
 const source=browseSource(combined,data[0].source,30);
 assert.ok(source.known);
 assert.equal(source.charges[0].readable,6);
 assert.equal(source.charges[0].publicCount,5);
 const report=significantRanges(combined,data[0].source,0,data[0].bytes.length,50);
 assert.ok(report.known);
 assert.equal(report.positions.length,6);
 assert.equal(report.positions.filter(item=>!item.disclosed).length,1);
 const stats=occupancy(combined,40,10);
 assert.equal(stats.branches[0].public,2);
 assert.equal(stats.branches[0].held,1);
 const recover=await memoryProof(data)(combined.entries[0].source);
 assert.ok(recover?.includes(Buffer.from("<heading>")));
});
