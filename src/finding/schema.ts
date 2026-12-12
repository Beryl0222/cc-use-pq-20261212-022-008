import {machineName,unit} from "../xml/cursor.js";
const types=["letter","library","register"] as const;
export type Category=typeof types[number];
export type Piece={type:"piece";id:string;heading:string;category:Category;at:number;owner:string;access:"public"|"room"};
export type Alias={type:"alias";local:string;id:string;at:number};
export type Link={type:"link";origin:string;target:string;relationship:"appendix"|"reply"|"context";at:number};
export type Payload=Piece|Alias|Link;
export type Element={name:string;attributes:Map<string,string>;fields:Map<string,string>};

function attributes(node:Element,keys:string[]) {
 if(node.attributes.size!==keys.length || keys.some(key=>!node.attributes.has(key))) throw new TypeError("archival attributes are incomplete");
 return Object.fromEntries([...node.attributes]);
}
function instant(value:unknown){
 return unit(typeof value==="string" && /^\d{1,10}$/.test(value)?Number(value):null,0,4_000_000_000,"invalid archival observation minute");
}
function fields(node:Element,keys:string[]){
 if(node.fields.size!==keys.length || keys.some(key=>!node.fields.has(key))) throw new TypeError("archival fields are incomplete");
}

export function interpret(node:Element):Payload {
 if(node.name==="piece"){
  const a=attributes(node,["id","category","at","owner","access"]);
  fields(node,["heading"]);
  const heading=node.fields.get("heading")!.trim();
  if(!heading || Buffer.byteLength(heading)>2048 || !types.includes(a.category as Category) ||
      (a.access!=="public" && a.access!=="room")) throw new TypeError("invalid archival piece");
  return {type:"piece",id:machineName(a.id),category:a.category as Category,at:instant(a.at),
   owner:machineName(a.owner),access:a.access,heading};
 }
 if(node.name==="alias"){
  const a=attributes(node,["local","id","at"]);
  fields(node,[]);
  return {type:"alias",local:machineName(a.local),id:machineName(a.id),at:instant(a.at)};
 }
 if(node.name==="link"){
  const a=attributes(node,["origin","target","relationship","at"]);
  fields(node,[]);
  if(a.relationship!=="appendix" && a.relationship!=="reply" && a.relationship!=="context") throw new TypeError("unknown archival relationship");
  return {type:"link",origin:machineName(a.origin),target:machineName(a.target),relationship:a.relationship,at:instant(a.at)};
 }
 throw new TypeError("unsupported archival catalog entry");
}
