import type { Registry } from "../registry/storage.js";
import type { Publication } from "../registry/types.js";
import { deny,day,id,ids,label,object,reject,time } from "../registry/rules.js";

function noticeInput(store:Registry,body:unknown,now:number,site:string) {
  const b=object(body,["id","replaces","title","description","validUntil","affected"]);
  const until=time(b.validUntil,"结束公告展示时间");
  if(until<=now || until>now+14*day) {
    reject("publication_period","公告有效期须不超过未来十四天");
  }
  const affected=ids(b.affected,"公开班次",0,40);
  for(const key of affected) {
    const duty=store.get("duties",key);
    if(duty.center!==site || duty.publishedAt===null) {
      reject("publication_scope","只能引用本站已经发布的班次");
    }
  }
  const row:Publication={id:id(b.id),site,
    title:label(b.title,"公告标题",90),description:label(b.description,"公告内容",600),
    at:now,validUntil:until,affected,retiredAt:null,successor:null};
  return {b,row};
}
export function publishNotice(store:Registry,body:unknown,now:number,site:string) {
  const {b,row}=noticeInput(store,body,now,site);
  const replaced=b.replaces==null ? null : store.get("publications",id(b.replaces,"旧公告"));
  if(replaced && replaced.site!==site) {
    deny();
  }
  if(replaced && (replaced.retiredAt!==null || replaced.validUntil<=now || replaced.at>now)) {
    reject("publication_stale","旧公告已经撤下、置换或到期");
  }
  store.insert("publications",row);
  if(replaced) {
    store.update("publications",{...replaced,successor:row.id,retiredAt:now});
  }
  return row;
}
export function retractNotice(store:Registry,body:unknown,now:number,site:string) {
  const row=store.get("publications",id(object(body,["id"]).id));
  if(row.site!==site) {
    deny();
  }
  if(row.retiredAt!==null || row.validUntil<=now) {
    reject("publication_stale","公告已经撤下或到期");
  }
  return store.update("publications",{...row,retiredAt:now});
}
export function noticesForSite(store:Registry,site:string,now:number,includeInactive=false) {
  const center=store.get("centers",site);
  const messages=store.where("publications","site",site).sort((a,b)=>b.at-a.at || a.id.localeCompare(b.id))
    .filter(x=>includeInactive || x.retiredAt===null && x.validUntil>now)
    .map(row=>({...row,duties:row.affected.map(id=>{
      const duty=store.get("duties",id);
      return {id,title:duty.title,
        state:duty.cancelledAt!==null ? "cancelled" : duty.closedAt!==null ? "closed" : "published",
        start:duty.start,end:duty.end};
    })}));
  return {site,name:center.name,messages};
}
