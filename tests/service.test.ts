import assert from "node:assert/strict";
import { test } from "node:test";
import { hour,minute } from "../src/registry/rules.js";
import { assignment,basePosition,desk,duty,end,geography,leave,nextDay,now,open,people,staffed } from "./fixture.js";

test("源站保持责任直到对方接收，接手前须有实际语种服务能力",async t=>{
  const d=await desk();
  t.after(d.close);
  await staffed(d,true);
  await d.post("/station/request","east",{id:"tourist",duty:"east-duty",language:"ar",summary:"询问展馆公共交通"});
  await d.post("/station/begin","east",{id:"tourist",volunteer:"a",steward:"east-front"});
  await d.post("/station/request","west",{id:"busy",duty:"west-duty",language:"ar",summary:"另一事项正在协助"});
  await d.post("/station/begin","west",{id:"busy",volunteer:"b",steward:"west-front"});
  const offer={id:"relay",request:"tourist",toDuty:"west-duty",expires:open+hour,reason:"近目的地可继续协助"};
  await d.post("/station/propose","east",offer);
  await d.fail("/station/propose","east",{...offer,id:"duplicate"},"referral_pending");
  const take={id:"relay",replacement:"tourist-west",volunteer:"b",steward:"west-front"};
  await d.fail("/station/take","east",take,"forbidden",403);
  await d.fail("/station/take","west",take,"volunteer_occupied");
  const origin=await d.get("/station/requests","east");
  assert.equal(origin.open[0].state,"serving");
  assert.equal(origin.outgoing[0].pending,true);
  d.advance(open+minute);
  await d.fail("/station/leave","east",{id:"visit-a",reference:"blocked-end"},"serving_request");
  await d.post("/station/finish","west",{id:"busy",result:"本地事项完成"});
  const moved=await d.post("/station/take","west",take,"handoff-verified");
  assert.equal(moved.target.center,"west");
  assert.equal(moved.target.volunteer,"b");
  await d.restart();
  const replay=await d.request("/station/take","west",take,{nonce:"handoff-verified"});
  assert.equal(replay.status,200);
  assert.deepEqual(replay.data.data,moved);
  assert.equal((await d.get("/station/requests","east")).completed[0].state,"referred");
  assert.equal((await d.get("/station/requests","west")).open[0].id,"tourist-west");
  await leave(d,"east","visit-a");
  await d.post("/station/finish","west",{id:"tourist-west",result:"已说明可下车的位置"});
  assert.equal((await d.get("/coordinator/audit","office")).valid,true);
  const report=await d.get("/coordinator/summary?district=central","office");
  assert.equal(report.move.betweenCenters,1);
  assert.equal(report.languages[0].started,3);
  assert.equal(report.languages[0].closed,2);
});

test("提议到期后来源继续站内办理，重复的旧提议无法接走",async t=>{
  const d=await desk();
  t.after(d.close);
  await staffed(d,true);
  await d.post("/station/request","east",{id:"ticket",duty:"east-duty",language:"ar",summary:"询问社区讲座"});
  const body={id:"first",request:"ticket",toDuty:"west-duty",expires:open+minute,reason:"查附近课程"};
  await d.post("/station/propose","east",body);
  d.advance(open+minute);
  const taken={id:"first",replacement:"west-ticket",volunteer:"b",steward:"person"};
  await d.fail("/station/take","west",taken,"referral_stale");
  assert.equal((await d.get("/station/requests","east")).outgoing[0].pending,false);
  const later=await d.post("/station/propose","east",{...body,id:"next",expires:open+hour});
  assert.equal(later.fromRequest,"ticket");
  await d.post("/station/refuse","west",{id:"next",reason:"本地临时无法接待"});
  await d.post("/station/begin","east",{id:"ticket",volunteer:"a",steward:"staff"});
  await d.post("/station/finish","east",{id:"ticket",result:"本地已完成"});
  assert.equal((await d.get("/station/requests","west")).open.length,0);
  assert.equal((await d.get("/station/requests","east")).completed[0].state,"closed");
});

test("短暂停台冻结新受理，正在协助的记录可结束，公告可替换且保留内部记录",async t=>{
  const d=await desk();
  t.after(d.close);
  await staffed(d);
  const request={id:"open-1",duty:"east-duty",language:"ar",summary:"到访者询问活动地址"};
  await d.post("/station/request","east",request);
  await d.post("/station/begin","east",{id:"open-1",volunteer:"a",steward:"east-front"});
  await d.post("/station/suspend","east",{id:"pause-1",duty:"east-duty",operator:"east-front",cause:"暂停来访接待"});
  await d.fail("/station/request","east",{...request,id:"new"},"desk_closed");
  await d.post("/station/finish","east",{id:"open-1",result:"本项仍已完成答复"});
  const first={id:"notice-old",title:"暂停窗口",description:"服务站正在处理现场事项",validUntil:end,affected:["east-duty"]};
  await d.post("/station/notice","east",first);
  const visible=await d.get("/notices?site=east");
  assert.equal(visible.messages[0].id,"notice-old");
  await d.fail("/station/notice","west",{...first,id:"wrong",replaces:"notice-old",affected:[]},"forbidden",403);
  d.advance(open+10*minute);
  await d.post("/station/reopen","east",{id:"pause-1"});
  await d.post("/station/notice","east",{...first,id:"notice-live",replaces:"notice-old",title:"恢复窗口"});
  const current=await d.get("/notices?site=east");
  assert.deepEqual(current.messages.map((x:{id:string})=>x.id),["notice-live"]);
  const kept=await d.get("/station/notices","east");
  assert.equal(kept.messages.find((x:{id:string})=>x.id==="notice-old").successor,"notice-live");
  const view=await d.get("/station/plan","east");
  assert.equal(view.shifts[0].interruptions.suspendedFor,10*minute);
  await d.post("/station/request","east",{...request,id:"now-available"});
});

test("按语种计算预约真实重叠量，到场时按原代号兑换唯一事项",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d,"east-duty","east",{positions:[
    basePosition("lead",{kind:"lead",skills:[],language:null}),basePosition("desk",{capacity:1}),
  ]});
  const booking={id:"apt",duty:"east-duty",language:"ar",start:open+20*minute,end:open+40*minute,contactCode:"tag"};
  await d.post("/station/book","east",booking);
  await d.fail("/station/book","east",{...booking,id:"same",start:open+30*minute,contactCode:"other"},"slot_full");
  const later={...booking,id:"later",start:open+40*minute,end:open+55*minute,contactCode:"another"};
  await d.post("/station/book","east",later);
  d.advance(open);
  const arrival={id:"apt",request:"apt-case",contactCode:"tag",summary:"社区登记预约"};
  await d.fail("/station/arrived-booking","east",arrival,"appointment_unavailable");
  d.advance(open+15*minute);
  await d.fail("/station/arrived-booking","east",{...arrival,contactCode:"wrong"},"contact_mismatch");
  const result=await d.post("/station/arrived-booking","east",arrival);
  assert.equal(result.request.state,"waiting");
  assert.equal(result.appointment.request,"apt-case");
  await d.fail("/station/arrived-booking","east",{...arrival,request:"other-case"},"appointment_unavailable");
  await d.post("/station/finish","east",{id:"apt-case",result:"已办结"});
  d.advance(end);
  await d.post("/station/close","east",{id:"east-duty"});
  const list=await d.get("/station/bookings","east");
  assert.deepEqual(list.totals,{scheduled:0,missed:1,arrived:1,cancelled:0});
  assert.equal(Object.hasOwn(list.appointments[0],"contactCode"),false);
});

test("取消一班释放已确认志愿者、团队只统计仍有效的时间",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d);
  await assignment(d,"east","east-duty","a","desk");
  const b={id:"apt",duty:"east-duty",language:"ar",start:open,end:open+20*minute,contactCode:"c100"};
  await d.post("/station/book","east",b);
  await d.post("/station/cancel","east",{id:"east-duty",reason:"站点临时改建"});
  const roster=await d.get("/self/duties","a");
  assert.equal(roster[0].status,"withdrawn");
  assert.equal(roster[0].assignment.reason,"站点临时改建");
  const appointments=await d.get("/station/bookings","east");
  assert.equal(appointments.appointments[0].status,"cancelled");
  assert.equal(appointments.appointments[0].waiver,"站点临时改建");
  const published=await d.get("/duties");
  assert.equal(published.duties[0].cancelled,true);
  await d.post("/coordinator/status","office",{id:"a",status:"on_leave"});
  assert.equal((await d.get("/self/profile","a")).person.status,"on_leave");
});

test("用品待查和实物未归还独立限制借用与关班",async t=>{
  const d=await desk();
  t.after(d.close);
  await staffed(d);
  for(const id of ["sign","lamp"]) {
    await d.post("/coordinator/kit","office",{id,center:"east",category:"display",description:"志愿服务用品"});
  }
  const checkout={id:"usage",visit:"visit-a",kits:["sign","lamp"],due:end,reference:"out-A"};
  await d.post("/station/checkout-kit","east",checkout);
  await d.fail("/station/checkout-kit","east",{...checkout,id:"duplicate",reference:"out-B",visit:"visit-c"},"kit_unavailable");
  d.advance(end);
  await leave(d,"east","visit-a");
  await leave(d,"east","visit-c");
  await d.fail("/station/close","east",{id:"east-duty"},"duty_kit_open");
  const returning={id:"usage",reference:"return-A",reports:[{id:"sign",condition:"usable"},{id:"lamp",condition:"inspection"}]};
  await d.fail("/station/return-kit","east",{...returning,reports:[returning.reports[0]]},"kit_count_mismatch");
  assert.deepEqual((await d.get("/station/kits","east")).ready,[]);
  await d.fail("/station/return-kit","west",returning,"forbidden",403);
  await d.post("/station/return-kit","east",returning);
  const view=await d.get("/station/kits","east");
  assert.deepEqual(view.ready,["sign"]);
  assert.deepEqual(view.inspectionQueue,["lamp"]);
  await d.post("/station/inspect-kit","east",{id:"lamp",result:"retired",reference:"not-reusable"});
  await d.post("/station/close","east",{id:"east-duty"});
  const report=await d.get("/station/closeout","east");
  assert.deepEqual(report.shifts[0].missingCredit,["visit-a","visit-c"]);
});
