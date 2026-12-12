import {ingest,parseManifest,readBounded} from "./finding/files.js";
import {unit} from "./xml/cursor.js";
import {foldersAt,findHolding,searchArchive,surveyChanges} from "./finding/search.js";
import {missingCatalog,publicGraph,sourceDetails} from "./finding/accession.js";
import {compareBranches,historyOfAliases,incoming} from "./finding/relationships.js";
import {checkPartitions,occupancy,significantRanges} from "./xml/analysis.js";
import {parcel,revisit,budgetLimit} from "./federation/portable.js";
import {archiveReceipts,storedParcel,storeParcel} from "./federation/deposit.js";
import {openDesk,serveDesks} from "./federation/reading-room.js";
import {reviseParcel} from "./federation/revisions.js";
import {exhibits,exhibitWindow} from "./finding/exhibit.js";
import {citationHistory,verifyCitations} from "./federation/citation-audit.js";
import {browseSource} from "./xml/consistency.js";

function numeric(raw:string,upper:number,name:string){
 return unit(/^\d+$/.test(raw)?Number(raw):null,0,upper,name);
}
function minute(raw:string){return numeric(raw,4_000_000_000,"catalog observation minute");}
async function file(path:string,maximum=256*1024){
 const raw=await readBounded(path,maximum);
 return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(raw)) as unknown;
}
async function commands([operation,path,...args]:string[]){
 if(!operation || !path) throw new TypeError("supply command and an offline archive path");
 if(operation==="open" && !args.length) return (await storedParcel(path)).receipt;
 if(operation==="desk" && args.length===1) return openDesk(await file(path,12*1024*1024),args[0]);
 if(operation==="partitions" && args.length===2) return checkPartitions(args[0],await readBounded(path,14*1024*1024),
  args[1].split(",").map(part=>numeric(part,65536,"archive block size")));
 if(operation==="receipt-history" && args.length===1){
  const list=await file(path);
  if(!Array.isArray(list) || list.some(x=>typeof x!=="string" || !x)) throw new TypeError("expected paths to receipt files");
  return archiveReceipts(list,args[0],300);
 }
 const [chunk,a,b,c,d,e,f]=args;
 const {catalog,verify}=await ingest(await parseManifest(path),numeric(chunk??"",65536,"ingestion block size"));
 const count=args.length-1;
 switch(operation){
  case "list":
   if(count===2)return foldersAt(catalog,minute(a),numeric(b,300,"folder count"));
   break;
  case "browse":
   if(count===2)return browseSource(catalog,a,numeric(b,600,"source detail capacity"));
   break;
  case "citation-history":
   if(count===5)return citationHistory(catalog,{branch:a,folder:b,id:c},minute(d),minute(e),220);
   break;
  case "citation-audit":
   if(count===3){
    const records=await file(a);
    if(!Array.isArray(records)) throw new TypeError("expected a list of archival citations");
    return verifyCitations(catalog,records,minute(b),numeric(c,3*1024*1024,"verification capacity"),verify);
   }
   break;
  case "source":
   if(count===3)return sourceDetails(catalog,a,minute(b),numeric(c,450,"display count"));
   break;
  case "ranges":
   if(count===3)return significantRanges(catalog,a,numeric(b,14*1024*1024,"evidence begin"),numeric(c,14*1024*1024,"evidence end"),500);
   break;
  case "branch-totals":
   if(count===1)return occupancy(catalog,minute(a),300);
   break;
  case "missing":
   if(count===2)return missingCatalog(catalog,a,minute(b),350);
   break;
  case "lookup":
   if(count===4)return findHolding(catalog,a,b,c,minute(d));
   break;
  case "search":
   if(count===3 || count===4)return searchArchive(catalog,a,minute(b),numeric(c,220,"search result count"),d);
   break;
  case "history":
   if(count===4)return surveyChanges(catalog,a,b,minute(c),minute(d),300);
   break;
  case "alias-history":
   if(count===3)return historyOfAliases(catalog,a,minute(b),minute(c),350);
   break;
  case "links":
   if(count===4)return incoming(catalog,a,b,c,minute(d),250);
   break;
  case "branch-compare":
   if(count===3)return compareBranches(catalog,a,b,minute(c),170);
   break;
  case "graph":
   if(count===4)return publicGraph(catalog,a,b,c,minute(d),150);
   break;
  case "serve":
   if(count===3)return serveDesks(catalog,await file(a),minute(b),numeric(c,8*1024*1024,"shared proof allowance"),verify);
   break;
  case "exhibit":
   if(count===3)return exhibits(catalog,await file(a),minute(b),numeric(c,3*1024*1024,"exhibit material allowance"),verify);
   break;
  case "exhibit-window":
   if(count===3)return exhibitWindow(catalog,await file(a),minute(b),minute(c));
   break;
  case "issue":
   if(count===5 || count===6){
    const result=await parcel(catalog,{branch:a,folder:b,id:c,through:minute(d),budget:numeric(e,budgetLimit,"finding aid allowance")},verify);
    return result.made&&f?storeParcel(f,result.parcel):result;
   }
   break;
  case "revise":
   if(count===3)return reviseParcel((await storedParcel(a)).payload,catalog,minute(b),numeric(c,budgetLimit,"new receipt allowance"),verify);
   break;
  case "revisit":
   if(count===1)return revisit((await storedParcel(a)).payload,verify);
   break;
 }
 throw new TypeError("unsupported archive command or argument count");
}
try{process.stdout.write(JSON.stringify(await commands(process.argv.slice(2)))+"\n");}
catch(error){
 process.stderr.write((error instanceof Error?error.message:"catalog processing stopped")+"\n");
 process.exitCode=1;
}
