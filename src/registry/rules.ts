import { createHash } from "node:crypto";

export class RuleError extends Error {
  constructor(public status:number,public code:string,message:string,public context?:unknown) {
    super(message);
  }
}
export function invalid(message:string):never {
  throw new RuleError(422,"invalid",message);
}
export function reject(code:string,message:string,context?:unknown):never {
  throw new RuleError(409,code,message,context);
}
export function absent(topic:string):never {
  throw new RuleError(404,"missing",topic+"没有登记");
}
export function deny():never {
  throw new RuleError(403,"forbidden","该岗位不能处理此记录");
}

export const minute=60_000;
export const hour=60*minute;
export const day=24*hour;
export const maxDate=Date.UTC(2100,0,1);

export type Input=Record<string,unknown>;
export function object(data:unknown, allowed?:readonly string[]):Input {
  if(!data || typeof data!=="object" || Array.isArray(data)) {
    invalid("需要 JSON 对象");
  }
  const value=data as Input;
  if(allowed && Object.keys(value).some(name=>!allowed.includes(name))) {
    invalid("存在非约定的字段");
  }
  return value;
}
export function id(value:unknown,label="编号"):string {
  if(typeof value!=="string" || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/.test(value)) {
    invalid(label+"格式不正确");
  }
  return value;
}
export function label(value:unknown,caption:string,max=180):string {
  if(typeof value!=="string" || !value.trim() || value.trim().length>max) {
    invalid(caption+"需要有效文字");
  }
  return value.trim();
}
export function integer(value:unknown,caption:string,min:number,max:number):number {
  if(typeof value!=="number" || !Number.isSafeInteger(value) || value<min || value>max) {
    invalid(caption+"需要范围内的整数");
  }
  return value;
}
export function time(value:unknown,caption="时间") {
  return integer(value,caption,1,maxDate);
}
export function interval(a:unknown,b:unknown) {
  const start=time(a,"起时");
  const end=time(b,"止时");
  if(end<=start) {
    invalid("止时须晚于起时");
  }
  return {start,end};
}
export function choice<T extends string>(value:unknown,options:readonly T[],caption:string):T {
  if(typeof value!=="string" || !options.includes(value as T)) {
    invalid(caption+"不支持");
  }
  return value as T;
}
export function array<T>(value:unknown,caption:string,min:number,max:number,parse:(row:unknown)=>T):T[] {
  if(!Array.isArray(value) || value.length<min || value.length>max) {
    invalid(caption+"数量超出范围");
  }
  return value.map(parse);
}
export function unique<T>(items:T[],caption:string) {
  if(new Set(items).size!==items.length) {
    invalid(caption+"存在重复项");
  }
  return items;
}
export function ids(value:unknown,caption:string,min=0,max=30) {
  return unique(array(value,caption,min,max,item=>id(item,caption)),caption);
}
export function overlaps(a:number,b:number,c:number,d:number) {
  return a<d && c<b;
}
export function inRange(at:number,from:number,until:number) {
  return from<=at && at<until;
}
export function beijingDay(at:number) {
  return Math.floor((at+8*hour)/day)*day-8*hour;
}
export function total<T>(rows:readonly T[],count:(x:T)=>number) {
  return rows.reduce((n,x)=>n+count(x),0);
}
function ordered(value:unknown):unknown {
  if(value===null || typeof value!=="object") {
    return value;
  }
  if(Array.isArray(value)) {
    return value.map(ordered);
  }
  const record=value as Input;
  return Object.fromEntries(Object.keys(record).sort().map(k=>[k,ordered(record[k])]));
}
export function digest(value:unknown) {
  return createHash("sha256").update(JSON.stringify(ordered(value))).digest("hex");
}
