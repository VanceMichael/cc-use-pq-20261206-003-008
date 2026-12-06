import { createHash,timingSafeEqual } from "node:crypto";
import { array,choice,deny,id,label,object,RuleError } from "../registry/rules.js";

export const roles=["coordinator","station","volunteer","finance"] as const;
export type Role=typeof roles[number];
export type Account={role:Role;id:string};

function digest(secret:string) {
  return createHash("sha256").update(secret).digest();
}

export function credentials(value:unknown) {
  const records=array(value,"凭据",0,1000,entry=>{
    const b=object(entry,["id","role","token"]);
    const raw=label(b.token,"凭据",128);
    if(!/^[A-Za-z0-9._~-]{24,128}$/.test(raw)) {
      throw new Error("服务凭据格式无效");
    }
    return {id:id(b.id),role:choice(b.role,roles,"职责"),hash:digest(raw)};
  });
  if(records.length!==new Set(records.map(x=>x.hash.toString("hex"))).size) {
    throw new Error("服务凭据不能重复");
  }
  return (header:string|undefined):Account=>{
    const match=/^Bearer ([A-Za-z0-9._~-]{24,128})$/.exec(header??"");
    const hash=match && digest(match[1]);
    const found=hash && records.find(x=>timingSafeEqual(x.hash,hash));
    if(!found) {
      throw new RuleError(401,"unauthenticated","请提供已登记的岗位凭据");
    }
    return {id:found.id,role:found.role};
  };
}
export function authorize(actor:Account,roles:Role[]) {
  if(!roles.includes(actor.role)) {
    deny();
  }
}
