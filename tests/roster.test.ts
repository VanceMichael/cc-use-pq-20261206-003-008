import assert from "node:assert/strict";
import { test } from "node:test";
import { hour,minute } from "../src/registry/rules.js";
import { arrive,assignment,basePosition,desk,duty,end,geography,nextDay,now,open,people } from "./fixture.js";

test("同一站点服务窗口与负责人约束，公开查询仅提供班次资料",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await d.fail("/coordinator/draft","office",{id:"bad",center:"east",service:"guidance",title:"未指定负责人",
    start:open,end,positions:[basePosition("desk")]},"missing_lead");
  await duty(d);
  await d.post("/coordinator/draft","office",{id:"over",center:"east",service:"guidance",title:"重叠班",
    start:open+minute,end:end+minute,positions:[basePosition("lead",{kind:"lead",skills:[],language:null})]});
  await d.fail("/coordinator/publish","office",{id:"over"},"duplicate_service_window");
  const first=await assignment(d,"east","east-duty","a","desk");
  assert.equal(first,"east-duty-a");
  const openDuties=await d.get("/duties?district=central");
  assert.equal(openDuties.duties.length,1);
  assert.equal(openDuties.duties[0].title,"来访指引");
  assert.equal(Object.hasOwn(openDuties.duties[0],"volunteers"),false);
  assert.equal((await d.get("/duties?district=west-city")).duties.length,0);
  assert.equal((await d.request("/station/plan")).status,401);
  assert.equal((await d.request("/coordinator/network?district=central","a")).status,403);
});

test("发两张时间相交邀请，接受时重新核对，只确认其中一张",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d);
  await duty(d,"west-duty","west");
  await d.post("/station/offer","east",{id:"east-a",duty:"east-duty",position:"desk",volunteer:"a",expires:open});
  await d.post("/station/offer","west",{id:"west-a",duty:"west-duty",position:"desk",volunteer:"a",expires:open});
  const results=await Promise.all(["east-a","west-a"].map(id=>d.request("/self/accept","a",{id})));
  assert.deepEqual(results.map(x=>x.status).sort(),[201,409]);
  const fail=results.find(x=>x.status===409)!;
  assert.equal(fail.data.error,"not_eligible");
  assert.equal(fail.data.details.conflicts.length,1);
  const roster=await d.get("/self/duties","a");
  assert.deepEqual(roster.map((x:{status:string})=>x.status).sort(),["confirmed","invited"]);
  await d.fail("/self/retract-availability","a",{id:"free-a"},"committed_availability");
  const wins=results[0].status===201 ? "east" : "west";
  const cancelled=await d.post("/station/cancel",wins,{id:wins+"-duty",reason:"改为其他服务日"});
  assert.equal(cancelled.released.length,1);
  await d.post("/self/retract-availability","a",{id:"free-a"});
});

test("邀约保留过期立即恢复，收到邀请人和实际到场人分别核对",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d,"east-duty","east",{positions:[
    basePosition("lead",{kind:"lead",skills:[],language:null}),basePosition("desk",{capacity:1}),
  ]});
  await d.post("/station/offer","east",{id:"short",duty:"east-duty",position:"desk",volunteer:"a",expires:now+minute});
  await d.fail("/station/offer","east",{id:"after",duty:"east-duty",position:"desk",volunteer:"b",expires:open},"position_full");
  await d.fail("/self/accept","b",{id:"short"},"forbidden",403);
  d.advance(now+minute);
  await d.fail("/self/accept","a",{id:"short"},"invitation_expired");
  const after=await assignment(d,"east","east-duty","b","desk");
  await d.post("/coordinator/revoke","office",{id:"ar-b",reason:"语种登记已失效"});
  const plan=await d.get("/station/plan","east");
  assert.equal(plan.shifts[0].recruitment[1].qualificationChanges[0].volunteer,"b");
  d.advance(open);
  await d.fail("/station/arrive","west",{id:"wrong",roster:after,reference:"ref"},"forbidden",403);
  const prevented=await d.fail("/station/arrive","east",{id:"not-valid",roster:after,reference:"ref"},"qualification_changed");
  assert.deepEqual(prevented.details.issues,["language:ar"]);
  assert.equal((await d.get("/station/plan","east")).shifts[0].staffing[1].present,0);
});

test("团队保留的席位在公开招募时生效，释放后可再使用",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d,"east-duty","east",{positions:[
    basePosition("lead",{kind:"lead",skills:[],language:null}),basePosition("desk",{capacity:1}),
  ]});
  await d.post("/coordinator/partner","office",{id:"partner-1",partner:"campus",site:"east",
    from:now,until:nextDay,services:["guidance"],limit:1});
  await d.post("/station/claim-seats","east",{id:"reserve-partner",agreement:"partner-1",duty:"east-duty",
    position:"desk",seats:1});
  await d.fail("/station/offer","east",{id:"a-offer",duty:"east-duty",position:"desk",volunteer:"a",expires:open},"position_full");
  await d.fail("/coordinator/close-partner","office",{id:"partner-1",reason:"提前终止"},"agreement_has_commitments");
  await d.post("/station/release-seats","east",{id:"reserve-partner",reason:"校方确认无需该席"});
  const filled=await assignment(d,"east","east-duty","a","desk");
  const report=await d.get("/station/partners","east");
  assert.equal(report.agreements[0].commitments[0].released,true);
  assert.equal(filled,"east-duty-a");
  const ended=await d.post("/coordinator/close-partner","office",{id:"partner-1",reason:"校方关闭合作额度"});
  assert.equal(ended.closedAt,now);
});

test("团队档期按实际相交时间兑现，连续时段各保留一位",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d);
  await duty(d,"cross","east",{service:"orientation",start:open+minute,end:end+minute});
  await duty(d,"next","east",{start:end,end:end+hour});
  await d.post("/coordinator/partner","office",{id:"teams",partner:"campus",site:"east",
    from:now,until:nextDay,services:["guidance","orientation"],limit:1});
  const body={id:"first-seat",agreement:"teams",duty:"east-duty",position:"desk",seats:1};
  await d.post("/station/claim-seats","east",body);
  await d.fail("/station/claim-seats","east",{...body,id:"cross-seat",duty:"cross"},"partner_capacity");
  const next=await d.post("/station/claim-seats","east",{...body,id:"next-seat",duty:"next"});
  assert.equal(next.seats,1);
  const list=await d.get("/station/partners","east");
  assert.deepEqual(list.agreements[0].commitments.map((x:{id:string})=>x.id),["first-seat","next-seat"]);
});

test("实训通过生成新资质，可认领后续班次，既有班次和实训不能一起占时",async t=>{
  const d=await desk();
  t.after(d.close);
  await geography(d);
  await people(d);
  await duty(d);
  await assignment(d,"east","east-duty","a","desk");
  const program={id:"training",site:"west",skill:"advanced",title:"安全服务须知",start:open,end:open+hour,
    trainer:"coach-A",seats:1,validDays:3};
  await d.post("/coordinator/course","office",program);
  await d.fail("/coordinator/course","office",{...program,id:"training-overlap"},"trainer_busy");
  await d.fail("/self/course","a",{id:"conflict",workshop:"training"},"training_overlap");
  await d.post("/self/course","b",{id:"signed",workshop:"training"});
  await d.fail("/self/course","c",{id:"over",workshop:"training"},"workshop_full");
  d.advance(open+hour);
  await d.fail("/station/training-close","west",{id:"training"},"workshop_open_work");
  const outcome={id:"signed",result:"qualified",reference:"passed-b",certificate:"advanced-b"};
  await d.fail("/station/training-result","east",outcome,"forbidden",403);
  const record=await d.post("/station/training-result","west",outcome);
  assert.equal(record.state,"qualified");
  await d.post("/station/training-close","west",{id:"training"});
  await duty(d,"advanced-desk","west",{start:end+minute,end:end+hour,positions:[
    basePosition("lead",{kind:"lead",language:null,skills:[]}),basePosition("desk",{skills:["advanced"]}),
  ]});
  const offered=await assignment(d,"west","advanced-desk","b","desk",{expires:end});
  assert.equal(offered,"advanced-desk-b");
  await d.fail("/station/offer","west",{id:"missing",duty:"advanced-desk",position:"desk",volunteer:"a",expires:end},"not_eligible");
  assert.equal((await d.get("/self/profile","b")).credentials.some((r:{id:string})=>r.id==="advanced-b"),true);
});
