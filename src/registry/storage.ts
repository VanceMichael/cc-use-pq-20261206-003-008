import { DatabaseSync } from "node:sqlite";
import type { Data } from "./types.js";
import { absent,digest,reject } from "./rules.js";

type Topic=keyof Data;
interface Operation {
  actor:string;
  action:string;
  key:string;
  body:unknown;
  subject:string;
  time:number;
}

export class Registry {
  readonly db:DatabaseSync;
  constructor(filename:string) {
    this.db=new DatabaseSync(filename);
    try {
      this.db.exec(`
        PRAGMA journal_mode=WAL;
        PRAGMA synchronous=FULL;
        PRAGMA busy_timeout=2500;
        CREATE TABLE IF NOT EXISTS records (
          topic TEXT NOT NULL,
          id TEXT NOT NULL,
          body TEXT NOT NULL CHECK(json_valid(body)),
          PRIMARY KEY(topic,id)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS calls (
          actor TEXT NOT NULL,
          operation TEXT NOT NULL,
          nonce TEXT NOT NULL,
          binding TEXT NOT NULL,
          result TEXT NOT NULL CHECK(json_valid(result)),
          PRIMARY KEY(actor,operation,nonce)
        ) STRICT;
        CREATE TABLE IF NOT EXISTS journal (
          seq INTEGER PRIMARY KEY,
          subject TEXT NOT NULL,
          actor TEXT NOT NULL,
          operation TEXT NOT NULL,
          time INTEGER NOT NULL
        ) STRICT;
        CREATE INDEX IF NOT EXISTS record_journal on journal(subject,seq);
      `);
      for(const k of ["volunteer","center","duty","visit","to","roster"] as const) {
        this.db.exec(`CREATE INDEX IF NOT EXISTS record_${k} ON records(topic,json_extract(body,'$.${k}'))`);
      }
    } catch(error) {
      this.db.close();
      throw error;
    }
  }

  find<T extends Topic>(topic:T,id:string):Data[T]|undefined {
    const row=this.db.prepare("SELECT body FROM records WHERE topic=? AND id=?").get(topic,id);
    return row ? JSON.parse(String(row.body)) as Data[T] : undefined;
  }
  get<T extends Topic>(topic:T,id:string):Data[T] {
    return this.find(topic,id)??absent(topic);
  }
  all<T extends Topic>(topic:T):Data[T][] {
    return this.db.prepare("SELECT body FROM records WHERE topic=? ORDER BY id").all(topic)
      .map(x=>JSON.parse(String(x.body)) as Data[T]);
  }
  where<T extends Topic>(topic:T,attribute:keyof Data[T]&string,value:string):Data[T][] {
    if(!/^[a-zA-Z][a-zA-Z0-9_]*$/.test(attribute)) {
      throw new Error("invalid record selector");
    }
    return this.db.prepare(`SELECT body FROM records WHERE topic=? AND json_extract(body,'$.${attribute}')=? ORDER BY id`)
      .all(topic,value).map(x=>JSON.parse(String(x.body)) as Data[T]);
  }
  insert<T extends Topic>(topic:T,data:Data[T]) {
    const result=this.db.prepare("INSERT OR IGNORE INTO records VALUES(?,?,?)").run(topic,data.id,JSON.stringify(data));
    if(result.changes!==1) {
      reject("already_exists","编号已经使用",{topic,id:data.id});
    }
    return data;
  }
  update<T extends Topic>(topic:T,data:Data[T]) {
    const result=this.db.prepare("UPDATE records SET body=? WHERE topic=? AND id=?").run(JSON.stringify(data),topic,data.id);
    if(result.changes!==1) {
      absent(topic);
    }
    return data;
  }
  private atomic<T>(write:boolean,execute:()=>T):T {
    this.db.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
    try {
      const result=execute();
      this.db.exec("COMMIT");
      return result;
    } catch(error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  view<T>(execute:()=>T) {
    return this.atomic(false,execute);
  }
  perform(operation:Operation,execute:()=>unknown) {
    const {actor,action,key,body,subject,time}=operation;
    const binding=digest(body);
    return this.atomic(true,()=>{
      const known=this.db.prepare("SELECT binding,result FROM calls WHERE actor=? AND operation=? AND nonce=?").get(actor,action,key);
      if(known) {
        if(known.binding!==binding) {
          reject("key_conflict","同一个办理凭据已绑定不同请求");
        }
        return {replay:true,data:JSON.parse(String(known.result)) as unknown};
      }
      const data=execute();
      this.db.prepare("INSERT INTO calls VALUES(?,?,?,?,?)").run(actor,action,key,binding,JSON.stringify(data));
      this.db.prepare("INSERT INTO journal(subject,actor,operation,time) VALUES(?,?,?,?)").run(subject,actor,action,time);
      return {replay:false,data};
    });
  }
  history(subject:string,after:number,limit:number) {
    const entries=this.db.prepare("SELECT * FROM journal WHERE subject=? AND seq>? ORDER BY seq LIMIT ?").all(subject,after,limit+1);
    return {entries:entries.slice(0,limit),next:entries.length>limit ? entries[limit-1].seq : null};
  }
  close() {
    this.db.close();
  }
}
