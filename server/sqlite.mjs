import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

// Self-hosted SQLite only. Read authorization is evaluated by the caller on every
// request. total_changes covers this connection; data_version covers other writers.
// A changed database between the read and put must never seed a new generation.
function localReadMemo(sqlite){
  const revision=sqlite.prepare('SELECT total_changes() AS writes, data_version FROM pragma_data_version');
  const entries=new Map(),budget=24*1024*1024;
  let previous,bytes=0;
  function epoch(){
    const {writes,data_version}=revision.get(),id=writes+'/'+data_version;
    if(previous!==id){entries.clear();bytes=0;previous=id;}
    return id;
  }
  function remove(key){
    const entry=entries.get(key);
    if(entry){bytes-=entry.size;entries.delete(key);}
  }
  return key=>{
    const stamp=epoch(),entry=entries.get(key);
    if(entry&&entry.until>Date.now()){
      entries.delete(key);entries.set(key,entry);
      return {value:entry.value};
    }
    remove(key);
    return {put(value){
      const size=2*(key.length+value.length);
      if(size>budget||stamp!==epoch())return;
      remove(key);
      while(bytes+size>budget||entries.size>=256)remove(entries.keys().next().value);
      entries.set(key,{value,size,until:Date.now()+90000});bytes+=size;
    }};
  };
}

export function openDatabase(filename){
  if(filename!==':memory:')mkdirSync(dirname(filename),{recursive:true});
  const sqlite=new DatabaseSync(filename);
  sqlite.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;');
  sqlite.exec('CREATE TABLE IF NOT EXISTS schema_migrations(name TEXT PRIMARY KEY)');
  const migrations=new URL('../drizzle/',import.meta.url);
  sqlite.exec('BEGIN IMMEDIATE');
  try{
    for(const file of readdirSync(migrations).filter(f=>f.endsWith('.sql')).sort()){
      if(sqlite.prepare('SELECT 1 FROM schema_migrations WHERE name=?').get(file))continue;
      sqlite.exec(readFileSync(new URL(file,migrations),'utf8'));
      sqlite.prepare('INSERT INTO schema_migrations VALUES(?)').run(file);
    }
    sqlite.exec('COMMIT');
  }catch(e){sqlite.exec('ROLLBACK');sqlite.close();throw e;}
  function statement(sql,args=[]){
    return {sql,args,bind:(...values)=>statement(sql,values),all:()=>({results:sqlite.prepare(sql).all(...args)})};
  }
  return {prepare:statement,readMemo:localReadMemo(sqlite),close:()=>sqlite.close(),batch(statements){
    sqlite.exec('BEGIN IMMEDIATE');
    try{
      const result=statements.map(s=>({meta:sqlite.prepare(s.sql).run(...s.args)}));
      sqlite.exec('COMMIT');return result;
    }catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
}
