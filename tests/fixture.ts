import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync,rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Registry } from "../src/registry/storage.js";
import { day,hour,minute } from "../src/registry/rules.js";
import { startServer } from "../src/transport/http.js";

export const midnight=Date.parse("2026-12-10T00:00:00+08:00");
export const open=midnight+10*hour;
export const end=open+2*hour;
export const now=open-hour;
export const nextDay=midnight+day;
export const timeUnit=minute;
const account={
  office:["coordinator","network"], finance:["finance","budget"], east:["station","east"],
  west:["station","west"], c:["volunteer","c"], a:["volunteer","a"], b:["volunteer","b"], d:["volunteer","d"],
} as const;
type Account=keyof typeof account;
type Props=Record<string,unknown>;

function token(name:Account) {
  return "isolated-test-access-token-"+name;
}

export async function desk() {
  const dir=mkdtempSync(join(tmpdir(),"volunteer-network-test-"));
  let repo:Registry;
  let server:ReturnType<typeof startServer>;
  let connection:string;
  let at=now;
  let serial=0;

  async function boot() {
    repo=new Registry(join(dir,"service.sqlite"));
    const accounts=(Object.keys(account) as Account[]).map(x=>({role:account[x][0],id:account[x][1],token:token(x)}));
    server=startServer(repo,accounts,()=>at);
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    connection="http://127.0.0.1:"+(server.address() as AddressInfo).port;
  }

  async function stop() {
    await new Promise<void>((done,fail)=>server.close(err=>err?fail(err):done()));
    repo.close();
  }

  async function request(path:string,actor?:Account,body?:Props,option:{nonce?:string;raw?:string;type?:string;method?:string}={}) {
    const headers:Record<string,string>={};
    if(actor) {
      headers.Authorization="Bearer "+token(actor);
    }
    const post=body!==undefined || option.raw!==undefined;
    if(post) {
      headers["Idempotency-Key"]=option.nonce??"test-call-"+ ++serial;
      headers["Content-Type"]=option.type??"application/json";
    }
    const result=await fetch(connection+path,{method:option.method??(post?"POST":"GET"),headers,
      body:option.raw??(body?JSON.stringify(body):undefined)});
    return {status:result.status,data:await result.json()};
  }
  await boot();
  return {
    request,
    advance(value:number) {assert.ok(value>=at);at=value;},
    async post(path:string,actor:Account,body:Props,nonce?:string):Promise<any> {
      const result=await request(path,actor,body,{nonce});
      assert.equal(result.status,201,JSON.stringify(result.data));
      assert.equal(result.data.replay,false);
      return result.data.data;
    },
    async get(path:string,actor?:Account):Promise<any> {
      const result=await request(path,actor);
      assert.equal(result.status,200,JSON.stringify(result.data));
      return result.data;
    },
    async fail(path:string,actor:Account,body:Props,err:string,status=409):Promise<any> {
      const result=await request(path,actor,body);
      assert.equal(result.status,status,JSON.stringify(result.data));
      assert.equal(result.data.error,err);
      return result.data;
    },
    async restart() {await stop();await boot();},
    async close() {await stop();rmSync(dir,{recursive:true,force:true});},
  };
}
export type Desk=Awaited<ReturnType<typeof desk>>;

export function basePosition(id:string,extra:Props={}) {
  return {id,kind:"interpreter",language:"ar",skills:["tour"],capacity:2,minimum:1,...extra};
}

export async function geography(d:Desk,monthlyBudget=600) {
  for(const site of ["east","west"]) {
    await d.post("/coordinator/centers","office",{id:site,name:"社区服务站 "+site,district:"central",
      services:["guidance","orientation"],languages:["zh","ar","en"],monthlyBudget});
  }
}
export async function people(d:Desk) {
  for(const person of ["a","b","c","d"] as const) {
    await d.post("/coordinator/people","office",{id:person,display:"志愿者 "+person,partner:person==="b" || person==="d"?"campus":"neighbors"});
    await d.post("/self/availability",person,{id:"free-"+person,start:now,end:nextDay+5*hour,districts:["central"]});
  }
  for(const person of ["a","b"] as const) {
    await d.post("/coordinator/certify","office",{id:"ar-"+person,volunteer:person,category:"language",subject:"ar",start:now,end:nextDay+2*hour});
    await d.post("/coordinator/certify","office",{id:"training-"+person,volunteer:person,category:"training",subject:"tour",start:now,end:nextDay+2*hour});
  }
}
export async function duty(d:Desk,key="east-duty",center="east",extra:Props={}) {
  const result=await d.post("/coordinator/draft","office",{id:key,center,service:"guidance",title:"来访指引",start:open,end,
    positions:[basePosition("lead",{kind:"lead",language:null,skills:[],capacity:1}),basePosition("desk")],...extra});
  await d.post("/coordinator/publish","office",{id:key});
  return result;
}
export async function assignment(d:Desk,site:"east"|"west",duty:string,person:"a"|"b"|"c"|"d",position:string,extra:Props={}) {
  const key=duty+"-"+person;
  await d.post("/station/offer",site,{id:key,duty,position,volunteer:person,expires:open,...extra});
  await d.post("/self/accept",person,{id:key});
  return key;
}
export async function staffed(d:Desk,west=false,budget=600) {
  await geography(d,budget);
  await people(d);
  await duty(d);
  const lead=await assignment(d,"east","east-duty","c","lead");
  const staff=await assignment(d,"east","east-duty","a","desk");
  const entries=[["east",lead,"visit-c"],["east",staff,"visit-a"]] as const;
  if(west) {
    await duty(d,"west-duty","west");
    const l=await assignment(d,"west","west-duty","d","lead");
    const i=await assignment(d,"west","west-duty","b","desk");
    d.advance(open);
    await arrive(d,"west",l,"visit-d");
    await arrive(d,"west",i,"visit-b");
  } else {
    d.advance(open);
  }
  for(const [site,r,visit] of entries) {
    await arrive(d,site,r,visit);
  }
}
export async function arrive(d:Desk,site:"east"|"west",r:string,visit:string) {
  return d.post("/station/arrive",site,{id:visit,roster:r,reference:"arrival-"+visit});
}
export async function leave(d:Desk,site:"east"|"west",visit:string) {
  return d.post("/station/leave",site,{id:visit,reference:"departure-"+visit});
}
