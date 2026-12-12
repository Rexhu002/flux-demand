// Offline self-hosted upgrade rehearsal. Never write through to the input DB.
// Publish the output only after verifying the full logical content of every row.
import {DatabaseSync,backup} from 'node:sqlite';
import {chmodSync,existsSync,linkSync,mkdtempSync,rmSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';
import {parseArgs,isDeepStrictEqual} from 'node:util';
import {openDatabase} from '../server/sqlite.mjs';
import {splitSidChange,hydrateSidDaily,sidPageStatements} from '../server/sid-storage.mjs';
import {workspaceRecordLimit} from '../server/api.mjs';

async function copySidStorage(){
  const {values:{input,output,inline}}=parseArgs({options:{
    input:{type:'string'},output:{type:'string'},inline:{type:'boolean',default:false}
  }});
  if(!input||!output||resolve(input)===resolve(output))throw Error('请指定不同的 --input 源数据库和 --output 新副本，可加 --inline 生成旧版副本。');
  if(['','-wal','-shm','-journal'].some(s=>existsSync(output+s)))throw Error('目标文件或关联日志已存在，请使用独立的新路径。');
  const dir=mkdtempSync(join(dirname(resolve(output)),'.sid-rehearsal-')),file=join(dir,'copy.sqlite');
  let db;
  try{
    const source=new DatabaseSync(resolve(input),{readOnly:true});
    try{
      if(!source.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='workspace_records'").get())throw Error('请选择已有流策数据库。');
      await backup(source,file);
    }finally{source.close();}
    chmodSync(file,0o600);
    db=openDatabase(file);
    if(db.prepare("SELECT 1 FROM backup_restore_jobs WHERE state<>'complete' AND expires_at>? LIMIT 1").bind(Date.now()).all().results.length)
      throw Error('存在未完成的备份导入。请先完成导入或等待任务到期。');
    const counts={mode:inline?'inline':'pages',checked:0,changed:0,observations:0};
    for(const table of ['workspace_records','company_records']){
      const named=table==='company_records';
      const where=(named?'company_id=? AND ':'')+"collection='demands' AND record_id=?";
      const keys=db.prepare("SELECT "+(named?'company_id':"'default'")+" company,record_id id FROM "+table+" WHERE collection='demands'").all().results;
      for(const {id,company} of keys){
        const args=named?[company,id]:[id];
        const read=()=>JSON.parse(db.prepare('SELECT payload FROM '+table+' WHERE '+where).bind(...args).all().results[0].payload);
        const row=read(),before=JSON.stringify(row);
        await hydrateSidDaily(db,company,[row]);
        counts.checked++;
        for(const stage of [...(row.segmentHistory||[]),row])counts.observations+=stage.sidDaily?.length||0;
        const full={c:'demands',k:id,v:row};
        const {change,pages}=inline?{change:full,pages:[]}:await splitSidChange(full);
        if(Buffer.byteLength(JSON.stringify(change))>workspaceRecordLimit)
          throw Error(inline?'有需求超过旧版 900 KB 上限，未生成旧版副本。请保留新版和完整数据库。':'有需求主体超过 900 KB，请先核对旧数据。');
        const next=JSON.stringify(change.v);
        if(next===before)continue;
        const statements=[db.prepare('UPDATE '+table+' SET payload=? WHERE '+where).bind(next,...args)];
        // The trigger which seeds adapter work also fires on metadata-only
        // updates. Preserve exactly the queued work present in the input.
        const seed='experiment_seed WHERE company=? AND demand=?';
        const queued=db.prepare('SELECT 1 FROM '+seed).bind(company,id).all().results.length;
        if(!queued)statements.push(db.prepare('DELETE FROM '+seed).bind(company,id));
        statements.push(...sidPageStatements(db,company,[change],pages,{guardSql:'SELECT 1',guardArgs:[]}));
        db.batch(statements);
        const check=read();
        await hydrateSidDaily(db,company,[check]);
        if(!isDeepStrictEqual(row,check))throw Error('数据核对失败，未生成副本。');
        counts.changed++;
      }
    }
    if(inline&&db.prepare('SELECT 1 FROM workspace_sid_pages LIMIT 1').all().results.length)
      throw Error('仍有独立明细未合并，未生成旧版副本。');
    if(db.prepare('PRAGMA integrity_check').all().results[0].integrity_check!=='ok')throw Error('数据库完整性检查未通过。');
    if(db.prepare('PRAGMA wal_checkpoint(TRUNCATE)').all().results[0].busy)throw Error('副本日志暂时无法合并。');
    db.close();db=null;
    linkSync(file,resolve(output)); // same filesystem, fail rather than overwrite
    console.log(JSON.stringify(counts));
  }finally{
    db?.close();
    rmSync(dir,{recursive:true,force:true});
  }
}
copySidStorage().catch(error=>{console.error(error.message);process.exitCode=1;});
