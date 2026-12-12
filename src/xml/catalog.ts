import {Cursor,machineName,unit,type Point,type Signal,type Token} from "./cursor.js";
import {interpret,type Element,type Payload} from "../finding/schema.js";

export type Origin=Point & {source:string;branch:string;folder:string};
type Entry={entry:Payload;origin:Origin};
export type Notice={source:string;reason:string;span:Point};
export type Catalogue={rows:Entry[];notices:Notice[];visited:string[];bytes:number};
type Open={name:string;span:Point;attributes:Map<string,string>;fields:Map<string,string>;invalid:string|null;value:string};

const maxSize=14*1024*1024;
export class CatalogReader {
 private readonly open:Open[]=[];
 private readonly cursor:Cursor;
 private closed=false;
 private seen=false;
 private readonly result:Catalogue;
 private spans=0;
 private broken=false;
 constructor(private readonly source:string,capacity=maxSize){
  machineName(source);
  this.result={rows:[],notices:[],visited:[],bytes:0};
  this.cursor=new Cursor(capacity,token=>this.accept(token));
 }
 private report(span:Point,reason:string){
  if(this.result.notices.length<1600) this.result.notices.push({source:this.source,reason,span});
 }
 private accept(signal:Signal){
  if(this.broken) return;
  if(signal.kind==="issue"){this.report(signal.span,signal.reason);return;}
  const token=signal.token;
  switch(token.kind){
   case "text":{
    const last=this.open.at(-1);
    if(!last || last.name!=="heading"){
     if(token.value.trim()) {
      if(last) last.invalid="only heading admits literal text";
      else this.report(token.span,"unexpected text outside the directory");
     }
    }else{
     if(Buffer.byteLength(last.value)+Buffer.byteLength(token.value)>2048) last.invalid="heading exceeds its bound";
     else last.value+=token.value;
    }
    return;
   }
   case "open":{
    this.openElement(token);
    if(token.empty) this.close(token.name,token.span);
    return;
   }
   case "close":this.close(token.name,token.span);
  }
 }
 private openElement(token:Extract<Token,{kind:"open"}>){
  if(this.open.length===5){this.report(token.span,"directory nesting is too deep");this.broken=true;return;}
  const parent=this.open.at(-1);
  const {name,span,attributes}=token;
  let invalid=null;
  if(!parent){
   if(this.seen || name!=="directory" || attributes.size!==0) invalid="unexpected directory root";
   this.seen=true;
  } else if(parent.name==="directory"){
   if(name!=="branch" || attributes.size!==1 || !attributes.has("code")) invalid="expected a labeled archive branch";
   else try { this.result.visited.push(machineName(attributes.get("code"))); }
   catch(error){invalid=(error as Error).message;}
  } else if(parent.name==="branch"){
   if(name!=="folder" || attributes.size!==1 || !attributes.has("code")) invalid="expected an archival folder";
   else try { machineName(attributes.get("code")); } catch(error){invalid=(error as Error).message;}
  } else if(parent.name==="folder"){
   if(name!=="piece" && name!=="alias" && name!=="link") invalid="unknown folder content";
  } else if(parent.name==="piece"){
   if(name!=="heading" || attributes.size!==0 || parent.fields.has("heading")) invalid="invalid heading element";
  } else invalid="nested element is not permitted";
  this.open.push({name,span,attributes,fields:new Map(),value:"",invalid});
 }
 private close(name:string,tail:Point){
  const current=this.open.pop();
  if(!current || current.name!==name){
   this.report(tail,"catalog close marker does not match opening marker");
   this.broken=true;
   return;
  }
  const span={offset:current.span.offset,end:tail.end};
  const parent=this.open.at(-1);
  if(!parent) this.closed=true;
  if(current.invalid || this.open.some(row=>row.invalid)){
   if(parent?.name==="piece") parent.invalid=current.invalid??"heading belongs to an invalid block";
   if(current.invalid) this.report(span,current.invalid);
   return;
  }
  if(name==="heading" && parent) { parent.fields.set("heading",current.value);return; }
  if(this.open.length!==3) return;
  if(this.result.rows.length===32000){this.report(span,"catalog row allowance exhausted");this.broken=true;return;}
  let entry:Payload;
  try {
   const cell:Element={name:current.name,attributes:current.attributes,fields:current.fields};
   entry=interpret(cell);
  } catch(error){
   if(!(error instanceof TypeError || error instanceof RangeError)) throw error;
   this.report(span,error.message);
   return;
  }
  this.result.rows.push({entry,origin:{...span,source:this.source,branch:this.open[1].attributes.get("code")!,
   folder:this.open[2].attributes.get("code")!}});
 }
 push(bytes:Uint8Array) {
  this.spans+=bytes.length;
  this.cursor.push(bytes);
 }
 end(){
  this.cursor.end();
  if(!this.closed && !this.broken && this.cursor.status()!=="halted") {
   this.report({offset:this.open.at(-1)?.span.offset??0,end:this.spans},"catalog ends before its final boundary");
  }
  this.result.bytes=this.spans;
  return this.result;
 }
}
export function readCatalogue(source:string,bytes:Buffer,block:number) {
 unit(bytes.length,1,maxSize,"catalog input exceeds allocation");
 unit(block,1,65536,"block size outside limits");
 const parser=new CatalogReader(source);
 try {
  for(let at=0;at<bytes.length;at+=block) parser.push(bytes.subarray(at,at+block));
  return parser.end();
 } catch(error) {
  if(!(error instanceof TypeError || error instanceof RangeError)) throw error;
  return {rows:[],notices:[{source,reason:error.message,span:{offset:0,end:bytes.length}}],visited:[],bytes:bytes.length};
 }
}
