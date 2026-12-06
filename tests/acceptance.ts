import assert from "node:assert/strict";
import { desk,end,leave,midnight,nextDay,open,staffed } from "./fixture.js";
import { minute } from "../src/registry/rules.js";

const d=await desk();
try {
  await staffed(d,true);
  await d.post("/station/request","east",{id:"visitor",duty:"east-duty",language:"ar",summary:"活动公交换乘"});
  await d.post("/station/begin","east",{id:"visitor",volunteer:"a",steward:"reception"});
  await d.post("/station/propose","east",{id:"relay",request:"visitor",toDuty:"west-duty",expires:open+40*minute,
    reason:"说明后续会面地点"});
  const input={id:"relay",replacement:"receiving",volunteer:"b",steward:"west-reception"};
  await d.post("/station/take","west",input,"accept-referral");
  await d.restart();
  assert.equal((await d.request("/station/take","west",input,{nonce:"accept-referral"})).status,200);
  assert.equal((await d.get("/station/requests","east")).completed[0].state,"referred");
  await d.post("/station/finish","west",{id:"receiving",result:"已指给抵达站点的出口和地标"});
  d.advance(end);
  await leave(d,"east","visit-a");
  await leave(d,"east","visit-c");
  await leave(d,"west","visit-b");
  await leave(d,"west","visit-d");
  await d.post("/station/close","east",{id:"east-duty"});
  await d.post("/station/close","west",{id:"west-duty"});
  assert.equal((await d.post("/station/confirm-hours","west",{id:"b-duty",visit:"visit-b",source:"site-book"})).recognized,120);
  d.advance(nextDay);
  const proof=await d.post("/coordinator/sheets","office",{id:"paper-b",volunteer:"b",from:midnight,until:nextDay});
  assert.equal(proof.minutes,120);
  await d.post("/self/expense","b",{id:"actual-b",visit:"visit-b",receipt:"metro-ticket",incurredAt:open-10*minute,
    cents:300,category:"transit"});
  await d.post("/station/expense","west",{id:"actual-b",decision:"approved",reason:"核对地铁凭单"});
  await d.post("/finance/pay","finance",{id:"actual-b",reference:"payment-confirmed"});
  assert.equal((await d.get("/finance/budget?site=west","finance")).paid,300);
  assert.equal((await d.get("/coordinator/audit","office")).valid,true);
  console.log("Acceptance passed: staffed desks, confirmed handoff, durable service hours and expense.");
} finally {
  await d.close();
}
