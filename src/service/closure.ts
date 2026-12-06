import type { Registry } from "../registry/storage.js";
import { deny,id,label,object,reject,total } from "../registry/rules.js";

export function suspended(store:Registry,duty:string) {
  return store.where("closures","duty",duty).find(x=>x.end===null)??null;
}
export function suspendDesk(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","duty","operator","cause"]);
  const duty=store.get("duties",id(b.duty));
  if(duty.center!==site) {
    deny();
  }
  if(duty.publishedAt===null || duty.cancelledAt!==null || now<duty.start || now>=duty.end ||
     duty.closedAt!==null || suspended(store,duty.id)) {
    reject("cannot_suspend","班次尚未开放、已结束或已暂停");
  }
  const row=store.insert("closures",{id:id(b.id),duty:duty.id,site,openedBy:id(b.operator),
    start:now,end:null,cause:label(b.cause,"暂停依据")});
  return {closure:row,waiting:store.where("requests","duty",duty.id).filter(x=>x.state==="waiting").map(x=>x.id)};
}
export function reopenDesk(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id"]);
  const row=store.get("closures",id(b.id));
  const duty=store.get("duties",row.duty);
  if(row.site!==site) {
    deny();
  }
  if(row.end!==null || now<=row.start || duty.closedAt!==null || now>=duty.end) {
    reject("cannot_reopen","只可恢复当前仍有剩余时间的暂停班次");
  }
  return store.update("closures",{...row,end:now});
}
export function closeOpenSuspension(store:Registry,duty:string,end:number) {
  const row=suspended(store,duty);
  if(row) {
    store.update("closures",{...row,end});
  }
}
export function downtime(store:Registry,duty:string,from:number,until:number) {
  const reports=store.where("closures","duty",duty)
    .filter(x=>x.start<until && (x.end===null || x.end>from))
    .sort((a,b)=>a.start-b.start);
  return {reports,suspendedFor:total(reports,x=>Math.max(0,Math.min(x.end??until,until)-Math.max(from,x.start)))};
}
