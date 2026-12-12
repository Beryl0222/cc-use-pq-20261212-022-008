import { createHash } from "node:crypto";

export type Point={offset:number;end:number};
export type Token=
 | {kind:"open";name:string;attributes:Map<string,string>;span:Point;empty:boolean}
 | {kind:"close";name:string;span:Point}
 | {kind:"text";value:string;span:Point};
export type Signal={kind:"token";token:Token}|{kind:"issue";span:Point;reason:string};
const markupCap=4096;
const textCap=64*1024;
const utf8=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true});

export function digest(raw:Uint8Array) { return createHash("sha256").update(raw).digest("hex"); }
export function machineName(value:unknown){
 if(typeof value!=="string" || !/^[A-Z][A-Z0-9_-]{1,32}$/.test(value)) throw new TypeError("invalid archival identifier");
 return value;
}
export function unit(value:unknown,min:number,max:number,message:string) {
 if(typeof value!=="number" || !Number.isSafeInteger(value) || value<min || value>max) throw new RangeError(message);
 return value;
}

function character(raw:string) {
 const named:Record<string,string>={amp:"&",lt:"<",gt:">",quot:'"',apos:"'"};
 if(Object.hasOwn(named,raw)) return named[raw];
 let value=NaN;
 if(/^#x[0-9A-Fa-f]{1,6}$/.test(raw)) value=Number.parseInt(raw.slice(2),16);
 if(/^#[0-9]{1,7}$/.test(raw)) value=Number.parseInt(raw.slice(1),10);
 if(!Number.isSafeInteger(value) || value>0x10ffff || (value>=0xd800 && value<=0xdfff) ||
    (value<32 && value!==9 && value!==10 && value!==13) || [0xfffe,0xffff].includes(value)) {
  throw new RangeError("unsupported character reference");
 }
 return String.fromCodePoint(value);
}

function text(raw:string) {
 if(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/.test(raw)) throw new RangeError("invalid Unicode document character");
 let restored="";
 let at=0;
 while(at<raw.length) {
  const point=raw.indexOf("&",at);
  if(point<0){restored+=raw.slice(at);break;}
  const result=raw.indexOf(";",point+1);
  if(result<0 || result-point>10) throw new RangeError("unterminated character reference");
  restored+=raw.slice(at,point)+character(raw.slice(point+1,result));
  at=result+1;
 }
 return restored;
}

function tags(raw:string,span:Point):Token {
 if(raw.length<3 || raw[0]!=="<" || raw.at(-1)!==">") throw new TypeError("incomplete tag");
 if(raw.startsWith("</")){
  const end=/^<\/([a-z][a-z-]{0,30})[ \t\r\n]*>$/.exec(raw);
  if(!end) throw new TypeError("invalid closing marker");
  return {kind:"close",name:end[1],span};
 }
 const begin=/^<([a-z][a-z-]{0,30})(?=[ \t\r\n/>])/.exec(raw);
 if(!begin) throw new TypeError("unsupported archival markup");
 const attributes=new Map<string,string>();
 const attribute=/[ \t\r\n]+([a-z][a-z-]{0,30})[ \t\r\n]*=[ \t\r\n]*(?:"([^"<]*)"|'([^'<]*)')/y;
 let position=begin[0].length;
 const empty=/\/[ \t\r\n]*>$/.test(raw);
 const limit=empty?raw.lastIndexOf("/"):raw.length-1;
 while(position<limit && /[^ \t\r\n]/.test(raw.slice(position,limit))){
  attribute.lastIndex=position;
  const found=attribute.exec(raw);
  if(!found || attribute.lastIndex>limit || attributes.has(found[1]) || attributes.size===14) {
   throw new TypeError("invalid catalog attributes");
  }
  attributes.set(found[1],text(found[2]??found[3]));
  position=attribute.lastIndex;
 }
 return {kind:"open",name:begin[1],attributes,span,empty};
}

export class Cursor {
 private readonly token=Buffer.alloc(textCap);
 private used=0;
 private position=0;
 private start=0;
 private quote=0;
 private mode:"body"|"markup"|"closed"|"halted"="body";
 constructor(private readonly limit:number,private readonly emit:(signal:Signal)=>void) {
  unit(limit,1,14*1024*1024,"source byte capacity exceeded");
 }

 private fault(reason:string,offset=this.start){
  this.mode="halted";
  this.emit({kind:"issue",span:{offset,end:this.position},reason});
 }
 private store(byte:number){
  const cap=this.mode==="body"?textCap:markupCap;
  if(this.used===cap){this.fault("catalog token exceeds memory allowance");return;}
  this.token[this.used++]=byte;
 }
 private drainBody(end:number){
  if(!this.used) return;
  const span={offset:this.start,end};
  let token:Token;
  try { token={kind:"text",value:text(utf8.decode(this.token.subarray(0,this.used))),span}; }
  catch(error){this.fault((error as Error).message);return;}
  this.used=0;
  this.emit({kind:"token",token});
 }
 private drainTag(){
  let token:Token;
  try { token=tags(utf8.decode(this.token.subarray(0,this.used)),{offset:this.start,end:this.position}); }
  catch(error){this.fault((error as Error).message);return;}
  this.used=0;
  this.mode="body";
  this.start=this.position;
  this.emit({kind:"token",token});
 }
 push(source:Uint8Array){
  if(this.mode==="closed") throw new Error("catalog cursor already closed");
  for(const byte of source){
   if(this.status()==="halted") break;
   if(this.position===this.limit){this.fault("catalog source length exceeds the allowance");break;}
   const current=this.position++;
   if(this.mode==="body"){
    if(byte!==60){this.store(byte);continue;}
    this.drainBody(current);
    if(this.status()==="halted") break;
    this.mode="markup"; this.start=current; this.store(byte);
    continue;
   }
   this.store(byte);
   if(this.status()==="halted") break;
   if(this.quote){
    if(byte===this.quote) this.quote=0;
   } else if(byte===34 || byte===39) this.quote=byte;
   else if(byte===62) this.drainTag();
  }
 }
 status(){return this.mode;}
 end(){
  if(this.mode==="closed" || this.mode==="halted") return;
  if(this.mode==="markup"){this.fault("source ends inside a tag");return;}
  this.drainBody(this.position);
  if(this.status()!=="halted") this.mode="closed";
 }
}
