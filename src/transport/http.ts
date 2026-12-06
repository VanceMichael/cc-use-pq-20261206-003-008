import { createServer,type IncomingMessage,type ServerResponse } from "node:http";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { Registry } from "../registry/storage.js";
import { RuleError,id,integer,object,time } from "../registry/rules.js";
import { authorize,credentials } from "./access.js";
import { noticesForSite } from "../service/notices.js";
import { mutations,queryId,views,viewPublic } from "./routes.js";

function reply(res:ServerResponse,status:number,body:unknown) {
  const bytes=Buffer.from(JSON.stringify(body));
  res.writeHead(status,{
    "Content-Type":"application/json; charset=utf-8",
    "Content-Length":bytes.length,
    "Cache-Control":"no-store",
  });
  res.end(bytes);
}
async function readBody(req:IncomingMessage) {
  if(!/^application\/json(?:;|$)/i.test(req.headers["content-type"]??"")) {
    req.resume();
    throw new RuleError(415,"media_type","办理请求需要 JSON");
  }
  const limit=96*1024;
  if(Number(req.headers["content-length"])>limit) {
    req.resume();
    throw new RuleError(413,"body_too_large","请求超过大小限制");
  }
  const chunks:Buffer[]=[];
  let size=0;
  for await(const value of req) {
    const buffer=Buffer.from(value);
    size+=buffer.length;
    if(size<=limit) {
      chunks.push(buffer);
    }
  }
  if(size>limit) {
    throw new RuleError(413,"body_too_large","请求超过大小限制");
  }
  try {
    return JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks))) as unknown;
  } catch {
    throw new RuleError(400,"bad_json","请求不是有效的 UTF-8 JSON");
  }
}
export function startServer(store:Registry,accounts:unknown,clock:()=>number=Date.now) {
  const authenticate=credentials(accounts);
  return createServer({requestTimeout:15000,headersTimeout:9000},async(req,res)=>{
    try {
      const url=new URL(req.url??"/","http://localhost");
      if(req.method==="GET") {
        if(url.pathname==="/health") {
          store.db.prepare("SELECT 1 FROM journal LIMIT 1").get();
          reply(res,200,{ok:true});
        } else if(url.pathname==="/duties") {
          reply(res,200,store.view(()=>viewPublic(store,url.searchParams,time(clock()))));
        } else if(url.pathname==="/notices") {
          reply(res,200,store.view(()=>noticesForSite(store,queryId(url.searchParams,"site"),time(clock()))));
        } else {
          const lookup=views.get(url.pathname);
          if(!lookup) {
            throw new RuleError(404,"route","没有这个查询入口");
          }
          const actor=authenticate(req.headers.authorization);
          authorize(actor,lookup.roles);
          reply(res,200,store.view(()=>lookup.run(store,url.searchParams,time(clock()),actor)));
        }
      } else if(req.method==="POST") {
        const route=mutations.get(url.pathname);
        if(!route) {
          throw new RuleError(404,"route","没有这个办理入口");
        }
        const actor=authenticate(req.headers.authorization);
        authorize(actor,route.roles);
        const token=id(req.headers["idempotency-key"],"Idempotency-Key");
        const body=object(await readBody(req));
        const now=time(clock());
        const subject=id(body[route.subject],route.subject);
        const result=store.perform({actor:actor.role+":"+actor.id,action:url.pathname,key:token,body,subject,time:now},
          ()=>route.run(store,body,now,actor));
        reply(res,result.replay?200:201,result);
      } else {
        res.setHeader("Allow","GET, POST");
        throw new RuleError(405,"method","只接受 GET 或 POST");
      }
    } catch(error) {
      if(error instanceof RuleError) {
        reply(res,error.status,{error:error.code,message:error.message,details:error.context});
      } else if(error instanceof Error && /database is (?:locked|busy)/i.test(error.message)) {
        res.setHeader("Retry-After","1");
        reply(res,503,{error:"busy",message:"请稍后使用原办理凭据重试"});
      } else {
        console.error(error instanceof Error ? error.message : "unexpected error");
        reply(res,500,{error:"internal",message:"无法完成请求"});
      }
    }
  });
}
function main() {
  const host=process.env.HOST??"127.0.0.1";
  const file=process.env.VOLUNTEER_ACCOUNTS;
  if(!file && !["127.0.0.1","::1","localhost"].includes(host)) {
    throw new Error("非本机监听须配置访问凭据");
  }
  const store=new Registry(process.env.VOLUNTEER_DB??"volunteers.sqlite");
  try {
    const accounts=file ? JSON.parse(readFileSync(file,"utf8")) : [];
    const server=startServer(store,accounts);
    server.on("error",error=>{
      console.error(error.message);
      store.close();
      process.exitCode=1;
    });
    server.listen(integer(Number(process.env.PORT??4173),"监听端口",0,65535),host,()=>{
      console.log("Volunteer service desk listening");
    });
    for(const signal of ["SIGINT","SIGTERM"] as const) {
      process.once(signal,()=>server.close(()=>store.close()));
    }
  } catch(error) {
    store.close();
    throw error;
  }
}
if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  main();
}
