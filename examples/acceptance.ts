import assert from "node:assert/strict";
import {mkdtemp,rm,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {tmpdir} from "node:os";
import {ingest,parseManifest} from "../src/finding/files.js";
import {searchArchive,findHolding} from "../src/finding/search.js";
import {parcel,verifyParcel} from "../src/federation/portable.js";
import {storeParcel,storedParcel} from "../src/federation/deposit.js";
import {collection,piece,folder,branch,xml} from "./collection.js";

const base=await mkdtemp(join(tmpdir(),"catalogue-acceptance-"));
try{
 const [north,south]=collection();
 const incomplete=xml("OTHER",branch("NORTH",folder("EXTRA",piece("PUBLIC","沿河馆藏"),piece("HALF","部分原件"))));
 incomplete.bytes=incomplete.bytes.subarray(0,incomplete.bytes.indexOf(Buffer.from("部分原件"))+2);
 const files=[north,south,incomplete];
 const manifest=join(base,"manifest.json");
 const entries=files.map(({source},n)=>({source,path:join(base,"collection-"+n+".xml")}));
 for(const [n,file] of files.entries())await writeFile(entries[n].path,file.bytes);
 await writeFile(manifest,JSON.stringify(entries));
 const places=await parseManifest(manifest);
 const tiny=await ingest(places,1),large=await ingest(places,65536);
 assert.deepEqual(tiny.catalog,large.catalog);
 assert.equal(tiny.catalog.issues.length,1);
 assert.equal(searchArchive(large.catalog,"馆藏",40,20).results[0].name,"NORTH:EXTRA:PUBLIC");
 const selected=findHolding(tiny.catalog,"NORTH","MAIN","FORMER",40);
 assert.ok(selected.available);
 assert.equal(selected.routes.length,1);
 const input={id:"FORMER",branch:"NORTH",folder:"MAIN",through:40,budget:8192};
 const issued=await parcel(tiny.catalog,input,tiny.verify);
 assert.ok(issued.made);
 const outfile=join(base,"stored.json");
 await storeParcel(outfile,issued.parcel);
 const saved=await storedParcel(outfile);
 assert.equal(saved.receipt.result.entry.name,"NORTH:MAIN:LETTER");
 const short=await parcel(large.catalog,{...input,budget:saved.receipt.bytes-1},large.verify);
 assert.equal(short.made,false);
 console.log(JSON.stringify({inputPieces:tiny.catalog.entries.length,diagnostics:tiny.catalog.issues.length,
  ticket:verifyParcel(issued.parcel).result,bytes:saved.receipt.bytes}));
}finally{await rm(base,{recursive:true,force:true});}
