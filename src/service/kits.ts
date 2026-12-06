import type { Registry } from "../registry/storage.js";
import type { Kit,KitLoan } from "../registry/types.js";
import { array,choice,deny,hour,id,ids,label,object,reject,time,unique } from "../registry/rules.js";
import { centered,liveDuty } from "./presence.js";

export function registerKit(store:Registry,input:unknown) {
  const b=object(input,["id","center","category","description"]);
  const center=store.get("centers",id(b.center)).id;
  const kit:Kit={id:id(b.id),center,category:id(b.category),condition:"usable",
    custody:null,description:label(b.description,"器材说明")};
  return store.insert("kits",kit);
}

export function checkoutKit(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","visit","kits","due","reference"]);
  const visit=store.get("visits",id(b.visit));
  const duty=centered(store.get("duties",visit.duty),site);
  const due=time(b.due);
  const ref=id(b.reference,"借出回执");
  if(!liveDuty(duty,now) || visit.last!==null || now<visit.first || due<=now || due>duty.end+hour) {
    reject("kit_window","用品须在当班到场期间借出，归还时限不晚于班后一个小时");
  }
  if(store.all("loans").some(x=>x.departure===ref)) {
    reject("kit_reference_used","借用回执已用");
  }
  const tools=ids(b.kits,"用品",1,20).map(id=>store.get("kits",id));
  const conflicts=tools.filter(x=>x.center!==site || x.condition!=="usable" || x.custody!==null);
  if(conflicts.length) {
    reject("kit_unavailable","用品不在本站、待检查或已被领用",{kits:conflicts.map(x=>x.id)});
  }
  const loan:KitLoan={id:id(b.id),center:site,visit:visit.id,volunteer:visit.volunteer,kits:tools.map(x=>x.id),
    borrowedAt:now,due,returnedAt:null,departure:ref,receipt:null,reports:[]};
  store.insert("loans",loan);
  for(const item of tools) {
    store.update("kits",{...item,custody:loan.id});
  }
  return loan;
}

export function returnKit(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","reports","reference"]);
  const loan=store.get("loans",id(b.id));
  const ref=id(b.reference,"归还回执");
  if(loan.center!==site) {
    deny();
  }
  if(loan.returnedAt!==null || now<=loan.borrowedAt || store.all("loans").some(x=>x.receipt===ref)) {
    reject("kit_already_returned","记录已归还、归还过早或回执已用");
  }
  const cases=array(b.reports,"清点结果",1,20,item=>{
    const value=object(item,["id","condition"]);
    return {id:id(value.id),condition:choice(value.condition,["usable","inspection"] as const,"归还状态")};
  });
  const keys=unique(cases.map(x=>x.id),"归还用品");
  if(keys.length!==loan.kits.length || keys.some(x=>!loan.kits.includes(x))) {
    reject("kit_count_mismatch","本次需要清点借用单上的全部用品");
  }
  for(const item of cases) {
    const kit=store.get("kits",item.id);
    if(kit.custody!==loan.id) {
      reject("kit_custody_changed","用品的保管关系已不符合借用记录");
    }
    store.update("kits",{...kit,condition:item.condition,custody:null});
  }
  return {loan:store.update("loans",{...loan,returnedAt:now,receipt:ref,reports:cases}),late:now>loan.due};
}

export function inspectKit(store:Registry,input:unknown,site:string) {
  const b=object(input,["id","result","reference"]);
  const kit=store.get("kits",id(b.id));
  if(kit.center!==site) {
    deny();
  }
  if(kit.condition!=="inspection" || kit.custody!==null) {
    reject("kit_not_inspectable","只可复核已归还且待检查的用品");
  }
  const reference=id(b.reference,"检查回执");
  const condition=choice(b.result,["usable","retired"] as const,"检查结果");
  return {kit:store.update("kits",{...kit,condition}),reference};
}

export function kitDesk(store:Registry,site:string,now:number) {
  const inventory=store.where("kits","center",site);
  const loans=store.where("loans","center",site);
  return {
    center:site,inventory,loans:loans.map(l=>({...l,overdue:l.returnedAt===null && l.due<now})),
    ready:inventory.filter(x=>x.condition==="usable" && x.custody===null).map(x=>x.id),
    inspectionQueue:inventory.filter(x=>x.condition==="inspection").map(x=>x.id),
  };
}
