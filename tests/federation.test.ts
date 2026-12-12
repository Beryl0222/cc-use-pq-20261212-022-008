import test from "node:test";
import assert from "node:assert/strict";
import {Federation} from "../src/federation/resolve.js";
import {searchArchive,foldersAt,surveyChanges} from "../src/finding/search.js";
import {sourceDetails,publicGraph,missingCatalog,difference} from "../src/finding/accession.js";
import {compareBranches,historyOfAliases,incoming} from "../src/finding/relationships.js";
import {citationHistory,verifyCitations} from "../src/federation/citation-audit.js";
import {exhibits,exhibitWindow} from "../src/finding/exhibit.js";
import {checkCompleteFeed} from "../src/xml/consistency.js";
import {fromMemory,memoryProof} from "../src/finding/files.js";
import {piece,branch,folder,alias,relation,collection,xml} from "../examples/collection.js";

const north={branch:"NORTH",folder:"MAIN"};
const south={branch:"SOUTH",folder:"MAIN"};
const history=()=>fromMemory(collection(),19);

test("same printed item code in separate branches keeps different meanings",()=>{
 const index=new Federation(history(),40);
 const a=index.find(north,"LETTER",false);
 const b=index.find(south,"LETTER",false);
 assert.ok(a.ok&&b.ok);
 assert.equal(a.value.name,"NORTH:MAIN:LETTER");
 assert.equal(b.value.name,"SOUTH:MAIN:LETTER");
 assert.notEqual(a.value.piece.heading,b.value.piece.heading);
 assert.notEqual(a.value.points[0].source,b.value.points[0].source);
 const pair=compareBranches(history(),"NORTH","SOUTH",40,10);
 assert.equal(pair.groups[0].local,"LETTER");
 assert.equal(pair.groups[0].visible.length,2);
});

test("old shelfmark links only to the authorized real target under its original folder",()=>{
 const lookup=new Federation(history(),40);
 const found=lookup.connect(north,"FORMER",false);
 assert.ok(found.available);
 assert.equal(found.entry.name,"NORTH:MAIN:LETTER");
 assert.ok(found.entry.points.length===2);
 assert.deepEqual(found.routes.map(item=>item.name),["NORTH:MAIN:ATTACH"]);
 assert.equal(found.unresolved.length,1);
 assert.equal(found.unresolved[0].message,"in-room study only");
 assert.deepEqual(found.unresolved[0].points,[]);
 assert.equal(lookup.find(south,"FORMER",false).ok,false);
});

test("current deposit contains only links that existed at the viewer time",()=>{
 const early=new Federation(history(),18).connect(north,"LETTER",false);
 const later=new Federation(history(),25).connect(north,"LETTER",false);
 assert.ok(early.available && later.available);
 assert.equal(early.routes.length,0);
 assert.equal(later.routes.length,1);
 const changes=surveyChanges(history(),"NORTH","MAIN",18,26,20);
 assert.ok(changes.details.some(row=>row.id==="LETTER" && row.current?.length===2));
 assert.ok(changes.details.some(row=>row.id==="ATTACH" && row.previous===null));
});

test("duplicate shelfmarks or cyclic aliases do not leak an arbitrary candidate to public lookup",()=>{
 const documents=[xml("SOURCE",branch("NORTH",folder("MAIN",
  piece("LETTER","前期资料"),alias("ALT","NEXT"),alias("NEXT","ALT")))),
  xml("SECOND",branch("NORTH",folder("MAIN",piece("LETTER","后期同号"))))];
 const index=new Federation(fromMemory(documents,2),50);
 const disputed=index.find(north,"LETTER",false);
 const cyclic=index.find(north,"ALT",false);
 assert.ok(!disputed.ok && !cyclic.ok);
 assert.match(disputed.issue.message,/incompatible/);
 assert.equal(disputed.issue.points.length,2);
 assert.match(cyclic.issue.message,/loops/);
 assert.equal(cyclic.issue.points.length,2);
});

test("search normalizes text and includes only visible collections in a branch",()=>{
 const cards=searchArchive(history(),"侨信",36,20);
 assert.equal(cards.total,1);
 assert.equal(cards.results[0].name,"SOUTH:MAIN:GUIDE");
 assert.ok(cards.proofBytes>20);
 assert.equal(searchArchive(history(),"侨信",20,20).total,0);
 assert.equal(searchArchive(history(),"馆内",40,20).total,0);
 assert.equal(searchArchive(history(),"侨信",36,20,"NORTH").total,0);
 const summary=foldersAt(history(),40,10);
 assert.equal(summary.count,2);
 assert.equal(summary.folders[0].visible,2);
});

test("catalog outage highlights only results that actually depended on its source",()=>{
 const data=history();
 const outcome=missingCatalog(data,"NORTH-FILE",40,20);
 assert.ok(outcome.seen);
 assert.ok(outcome.details.every(row=>row.ref.branch==="NORTH"));
 assert.ok(outcome.details.some(row=>row.ref.code==="LETTER" && row.after==="on-hold"));
 assert.equal(missingCatalog(data,"NOT-FOUND",40,20).seen,false);
 const source=sourceDetails(data,"NORTH-FILE",40,5);
 assert.ok(source.observed.every(row=>row.ref.branch==="NORTH"));
 assert.ok(source.physical>0);
});

test("graph cycles remain finite and incoming only returns visible routes",()=>{
 const data=collection();
 const loop=xml("RELATED",branch("NORTH",folder("MAIN",relation("ATTACH","LETTER","reply"))));
 const src=fromMemory([...data,loop],1);
 const plan=publicGraph(src,"NORTH","MAIN","FORMER",40,10);
 assert.ok(plan.available);
 assert.deepEqual(plan.nodes.map(row=>row.name),["NORTH:MAIN:LETTER","NORTH:MAIN:ATTACH"]);
 assert.equal(plan.routes.length,2);
 const path=incoming(src,"NORTH","MAIN","LETTER",40,10);
 assert.ok(path.known);
 assert.equal(path.references[0].incoming,"NORTH:MAIN:ATTACH");
 const restricted=incoming(src,"NORTH","MAIN","PRIVATE",40,10);
 assert.equal(restricted.known,false);
});

test("federated comparison distinguishes movement from real content changes",()=>{
 const initial=collection();
 const same=fromMemory(initial,5);
 const moved=fromMemory(initial.map(row=>({...row,source:row.source+"-MOVED"})),1);
 const report=difference(same,moved,40,30);
 assert.ok(report.findings.some(row=>row.ref.code==="LETTER"));
 assert.ok(report.findings.some(row=>row.ranges.gone.length>0));
 assert.ok(report.findings.every(row=>!row.different));
 const unchanged=difference(same,same,40,10);
 assert.equal(unchanged.changed,0);
});

test("alternate catalog lookup preserves historical aliases with conflicting later evidence",()=>{
 const current=collection();
 const reorder=xml("REVISION",branch("NORTH",folder("MAIN",alias("FORMER","ATTACH",26))));
 const report=historyOfAliases(fromMemory([...current,reorder],7),"NORTH",19,27,20);
 assert.equal(report.changes,1);
 assert.equal(report.results[0].before,"NORTH:MAIN:LETTER");
 assert.equal(report.results[0].actual,null);
 assert.match(report.results[0].newIssue??"",/incompatible/);
 assert.ok(report.results[0].bytes>100);
});

test("read-room history and examined bytes distinguish actual reuse",async()=>{
 const files=collection(), db=fromMemory(files,1);
 const timeline=citationHistory(db,{...north,id:"FORMER"},10,31,20);
 assert.equal(timeline.result[0].state.authorized,false);
 assert.ok(timeline.result.at(-1)?.state.authorized);
 const verified=await verifyCitations(db,[{...north,id:"FORMER"},{...north,id:"LETTER"}],40,8192,memoryProof(files));
 assert.equal(verified.results.length,2);
 assert.ok(verified.results.every(row=>row.canRecheck));
 assert.ok(verified.reused>0);
 const small=await verifyCitations(db,[{...north,id:"LETTER"}],40,1,memoryProof(files));
 assert.equal(small.results[0].canRecheck,false);
 assert.ok(small.results[0].affected.every(row=>/budget/.test(row.cause??"")));
});

test("common exhibit material is counted once without allowing unrelated holdings",async()=>{
 const files=collection();
 const data=fromMemory(files,7);
 const chosen=[{...north,id:"LETTER"},{...north,id:"ATTACH"},{...north,id:"PRIVATE"}];
 const progress=await exhibits(data,chosen,40,8192,memoryProof(files));
 assert.equal(progress.included.length,2);
 assert.equal(progress.included[1].extra,0);
 assert.equal(progress.out.length,1);
 assert.match(progress.out[0].reason,/in-room/);
 assert.equal(progress.used,progress.evidence.reduce((n,row)=>n+row.end-row.offset,0));
 const edges=exhibitWindow(data,chosen,18,26);
 assert.ok(edges.changes.some(row=>row.id.id==="ATTACH" && row.before===null));
});

test("complete-source preview rejects a proposed incomplete alternative without changing accepted results",()=>{
 const team=collection();
 const replacement={...team[0],bytes:team[0].bytes.subarray(0,-20)};
 const bad=checkCompleteFeed(team,replacement,"乡事",40,5000);
 assert.ok(!bad.accepted);
 assert.match(bad.cause,/incomplete/);
 const valid=xml(team[0].source,branch("NORTH",folder("MAIN",piece("LETTER","新资料卷"))));
 const plan=checkCompleteFeed(team,valid,"乡事",40,5000);
 assert.ok(plan.accepted);
 assert.equal(plan.old.total,1);
 assert.equal(plan.fresh.total,0);
 assert.ok(plan.differences.changed>0);
 assert.equal(searchArchive(history(),"乡事",40,10).total,1);
});
