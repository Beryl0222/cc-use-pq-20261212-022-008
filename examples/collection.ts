type Type="letter"|"library"|"register";
export function piece(id:string,heading:string,options:{at?:number;owner?:string;access?:"public"|"room";category?:Type}={}){
 return '<piece id="'+id+'" category="'+(options.category??"letter")+'" at="'+(options.at??10)+'" owner="'+
  (options.owner??"CITY")+'" access="'+(options.access??"public")+'"><heading>'+heading+"</heading></piece>";
}
export function alias(local:string,id:string,at=13){
 return '<alias local="'+local+'" id="'+id+'" at="'+at+'"/>';
}
export function relation(origin:string,target:string,role:"appendix"|"reply"|"context"="appendix",at=15){
 return '<link origin="'+origin+'" target="'+target+'" relationship="'+role+'" at="'+at+'"/>';
}
export function folder(code:string,...parts:string[]){return '<folder code="'+code+'">'+parts.join("")+"</folder>";}
export function branch(code:string,...parts:string[]){return '<branch code="'+code+'">'+parts.join("")+"</branch>";}
export function xml(code:string,...parts:string[]){return {source:code,bytes:Buffer.from("<directory>"+parts.join("")+"</directory>")};}
export function collection(){
 const north=xml("NORTH-FILE",branch("NORTH",folder("MAIN",
  piece("LETTER","乡事第一卷"),piece("ATTACH","同卷领条",{at:20,category:"register"}),
  piece("PRIVATE","馆内个别信件",{access:"room"}),alias("FORMER","LETTER"),
  relation("LETTER","ATTACH"),relation("LETTER","PRIVATE","context",18))));
 const south=xml("SOUTH-FILE",branch("SOUTH",folder("MAIN",
  piece("LETTER","另一馆的信包",{owner:"SOUTH"}),piece("GUIDE","晚期侨信",{at:34}),
  relation("LETTER","GUIDE","reply",35))));
 return [north,south];
}
