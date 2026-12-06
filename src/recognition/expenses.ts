import type { Registry } from "../registry/storage.js";
import type { Expense } from "../registry/types.js";
import { choice,day,deny,hour,id,integer,label,object,reject,time,total } from "../registry/rules.js";

export function calendarMonth(at:number) {
  const local=new Date(at+8*hour);
  return Date.UTC(local.getUTCFullYear(),local.getUTCMonth(),1)-8*hour;
}
function limitAt(store:Registry,site:string,month:number) {
  const budget=store.where("budgets","center",site).filter(x=>x.month===month)
    .sort((a,b)=>b.acceptedAt-a.acceptedAt)[0];
  return budget?.cents??store.get("centers",site).monthlyBudget;
}

export function expenseBalance(store:Registry,site:string,month:number) {
  if(month!==calendarMonth(month)) {
    reject("invalid_month","预算月份须使用北京时间月初");
  }
  const ledger=store.where("expenses","center",site).filter(x=>calendarMonth(x.incurredAt)===month);
  const pending=total(ledger.filter(x=>x.state==="filed"),x=>x.cents);
  const unpaid=total(ledger.filter(x=>x.state==="approved"),x=>x.cents);
  const paid=total(ledger.filter(x=>x.state==="paid"),x=>x.cents);
  const limit=limitAt(store,site,month);
  return {site,month,limit,pending,unpaid,paid,remaining:limit-unpaid-paid,ledger};
}

export function replaceBudget(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","center","month","cents"]);
  const site=id(b.center);
  const month=time(b.month);
  const current=expenseBalance(store,site,month);
  const cents=integer(b.cents,"月度上限分",0,10_000_000);
  if(cents<current.unpaid+current.paid || month<calendarMonth(now) ||
    store.where("budgets","center",site).some(x=>x.month===month && x.acceptedAt>=now)) {
    reject("budget_already_committed","不能更改已结束月份、压低已承诺额或重复覆盖同一版本");
  }
  return store.insert("budgets",{id:id(b.id),center:site,month,cents,acceptedAt:now});
}

export function submitExpense(store:Registry,input:unknown,now:number,person:string) {
  const b=object(input,["id","visit","receipt","incurredAt","cents","category"]);
  const visit=store.get("visits",id(b.visit));
  const duty=store.get("duties",visit.duty);
  if(visit.volunteer!==person) {
    deny();
  }
  const incurredAt=time(b.incurredAt,"支出时间");
  if(visit.last===null || duty.closedAt===null || incurredAt<visit.first-day || incurredAt>visit.last ||
    now<visit.last || now>=visit.last+45*day || !store.where("credits","visit",visit.id).length) {
    reject("expense_window","支出须与已经核对的近期志愿服务对应");
  }
  const receipt=id(b.receipt,"有效凭据");
  if(store.all("expenses").some(x=>x.receipt===receipt)) {
    reject("receipt_used","同一凭据已经登记");
  }
  const category=choice(b.category,["transit","materials"] as const,"用途");
  const row:Expense={
    id:id(b.id),center:duty.center,visit:visit.id,volunteer:person,receipt,incurredAt,submittedAt:now,
    cents:integer(b.cents,"费用分",1,category==="transit"?20_000:100_000),category,state:"filed",
    decision:null,decidedAt:null,paidAt:null,payment:null,
  };
  return store.insert("expenses",row);
}

export function decideExpense(store:Registry,input:unknown,now:number,site:string) {
  const b=object(input,["id","decision","reason"]);
  const row=store.get("expenses",id(b.id));
  if(row.center!==site) {
    deny();
  }
  if(row.state!=="filed") {
    reject("expense_resolved","费用已经审定");
  }
  const decision=choice(b.decision,["approved","denied"] as const,"费用审定");
  const reason=label(b.reason,"审定依据");
  const budget=expenseBalance(store,row.center,calendarMonth(row.incurredAt));
  if(decision==="approved" && row.cents>budget.remaining) {
    reject("budget_empty","该自然月剩余额度不足",{remaining:budget.remaining});
  }
  row.state=decision;
  row.decidedAt=now;
  row.decision=reason;
  return store.update("expenses",row);
}

export function payExpense(store:Registry,input:unknown,now:number) {
  const b=object(input,["id","reference"]);
  const row=store.get("expenses",id(b.id));
  const ref=id(b.reference,"付款回执");
  if(row.state!=="approved" || row.decidedAt===null || now<row.decidedAt ||
    store.all("expenses").some(x=>x.payment===ref)) {
    reject("expense_not_payable","须已审批并使用未登记的回执");
  }
  return store.update("expenses",{...row,state:"paid",paidAt:now,payment:ref});
}

export function personalExpenses(store:Registry,volunteer:string) {
  const items=store.where("expenses","volunteer",volunteer);
  const states=["filed","approved","paid","denied"] as const;
  return {volunteer,items,totals:states.map(state=>({
    state,cents:total(items.filter(x=>x.state===state),x=>x.cents),
  }))};
}
