import {DatabaseSync} from 'node:sqlite';
import {readFileSync,readdirSync,mkdirSync} from 'node:fs';
import {dirname} from 'node:path';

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
  return {prepare:statement,close:()=>sqlite.close(),batch(statements){
    sqlite.exec('BEGIN IMMEDIATE');
    try{
      const result=statements.map(s=>({meta:sqlite.prepare(s.sql).run(...s.args)}));
      sqlite.exec('COMMIT');return result;
    }catch(e){sqlite.exec('ROLLBACK');throw e;}
  }};
}
