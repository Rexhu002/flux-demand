// Run on the company host with its service identity and deployment environment.
import {DatabaseSync} from 'node:sqlite';
import {existsSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {imCredentials,sealImCredentials} from '../server/im-settings.mjs';

const [company,mode]=process.argv.slice(2);
const target=process.env.FLOWDESK_OWNER_SUBJECT;
const dir=process.env.DATA_DIR;
if(!company||!target||!dir||process.argv.length>4||mode&&mode!=='--apply')
  throw Error('用法：设置 DATA_DIR、FLOWDESK_OWNER_SUBJECT 后运行 node scripts/bind-owner.mjs 公司ID [--apply]');
const path=join(dir,'flowdesk.sqlite');
if(!existsSync(path))throw Error('指定目录没有工作台数据库');
const db=new DatabaseSync(path,{readOnly:!mode});
const oldPrincipal=JSON.stringify(['local','owner']),newPrincipal=JSON.stringify(['company-sso',target]);
// A demand grant does not transfer authorship. Count stored pointers only,
// without opening a document, replaying a reminder or migrating an old schema.
function retainedRecords(){
  const has=table=>!!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table);
  const totals={authoredNotes:0,privateNotes:0,reviewWatches:0,analysisDecisions:0,reviewEvents:0,correctionSettings:0};
  if(has('project_memory')){
    const current=db.prepare(`SELECT
        count(*) FILTER (WHERE m.actor=:owner) authoredNotes,
        count(*) FILTER (WHERE m.private_to=:owner) privateNotes,
        count(*) FILTER (WHERE m.actor=:owner AND m.private_to='' AND m.state='open'
          AND m.kind IN ('action','hypothesis') AND m.payload->>'$.watchKey' IS NOT NULL) reviewWatches,
        count(*) FILTER (WHERE m.actor=:owner AND m.private_to='' AND m.state='open'
          AND m.kind='decision' AND m.payload->>'$.analysisReceipt' IS NOT NULL) analysisDecisions
      FROM project_memory m WHERE m.company=:company AND m.detached=0 AND (m.actor=:owner OR m.private_to=:owner)
        AND NOT EXISTS(SELECT 1 FROM project_memory n WHERE n.company=m.company AND n.demand=m.demand
          AND n.thread=m.thread AND n.revision>m.revision)`).get({company,owner:oldPrincipal});
    Object.assign(totals,current);
    if(has('project_review_events'))totals.reviewEvents=db.prepare(`SELECT count(*) n FROM project_memory m
      JOIN project_review_events e ON e.memory_seq=m.seq
      WHERE m.company=? AND m.actor=? AND m.detached=0`).get(company,oldPrincipal).n;
  }
  if(has('correction_dispositions'))totals.correctionSettings=db.prepare(
    'SELECT count(*) n FROM correction_dispositions WHERE company=? AND principal=?').get(company,oldPrincipal).n;
  return totals;
}
try{
  db.exec(mode?'BEGIN IMMEDIATE':'BEGIN');
  if(company!=='default'&&!db.prepare('SELECT 1 FROM company_profiles WHERE id=?').get(company))
    throw Error('公司空间不存在');
  const count=table=>db.prepare('SELECT count(*) n FROM '+table+' WHERE company_id=? AND principal=?').get(company,oldPrincipal).n;
  const bots=db.prepare("SELECT * FROM im_bot_settings WHERE company_id=? AND issuer='local' AND subject='owner'").all(company);
  const retained=retainedRecords();
  const summary={company,from:'local/owner',to:'company-sso/'+target,demandOwnership:count('demand_visibility'),
    reminders:count('assistant_focus'),bots:bots.length,retained};
  console.log(JSON.stringify(summary));
  if(Object.values(retained).some(Boolean)){
    console.warn('以下记录仍归原账号，执行 --apply 也不会移交。按每条手记最新版计，含撤回，数量有重叠。'+
      '署名手记 '+retained.authoredNotes+' 条，私密手记 '+retained.privateNotes+' 条，复核约定 '+retained.reviewWatches+
      ' 条，关联分析的决定 '+retained.analysisDecisions+' 条。历史复核事件 '+retained.reviewEvents+
      ' 条，个人订正设置 '+retained.correctionSettings+' 条。历史计数不代表当前待办。');
    console.warn('切换到公司 SSO 后，新账号不能读取旧账号的私密手记，也不继承原作者权限和复核提醒。请在切换前备份整库，按授权核对需重新登记的复核约定。');
  }
  if(mode&&(summary.demandOwnership||summary.reminders||bots.length)){
    if(db.prepare('SELECT 1 FROM assistant_focus a JOIN assistant_focus b USING(company_id,item_id) WHERE a.company_id=? AND a.principal=? AND b.principal=?').get(company,oldPrincipal,newPrincipal))
      throw Error('新旧账号已有同一提醒的设置，请先核对。整批操作已取消');
    for(const row of bots){
      const env={FLOWDESK_IM_KEY:process.env.FLOWDESK_IM_KEY||Buffer.from(readFileSync(join(dir,'im-bot-key'),'utf8').trim(),'base64url').toString('base64')};
      const credentials=await imCredentials(row,[company,'local','owner'],env);
      const sealed=await sealImCredentials([company,'company-sso',target],row.id,credentials,env);
      db.prepare("UPDATE im_bot_settings SET issuer='company-sso',subject=?,iv=?,secret=?,version=version+1 WHERE company_id=? AND issuer='local' AND subject='owner' AND id=?").run(target,sealed.iv,sealed.secret,company,row.id);
    }
    for(const table of ['demand_visibility','assistant_focus'])
      db.prepare('UPDATE '+table+' SET principal=? WHERE company_id=? AND principal=?').run(newPrincipal,company,oldPrincipal);
    if(company==='default')db.prepare("UPDATE workspace_head SET revision=revision+1,token=? WHERE id=1").run(crypto.randomUUID());
    else db.prepare('UPDATE company_profiles SET revision=revision+1,token=? WHERE id=?').run(crypto.randomUUID(),company);
    db.prepare("INSERT INTO audit_events(company_id,action,at,actor_kind,actor_id,actor_label,request_id,detail) VALUES(?,'identity.bind',?,'service','deployment-cli','部署管理员',?,?)")
      .run(company,new Date().toISOString(),crypto.randomUUID(),JSON.stringify({changes:[{field:'principal',label:'账号绑定',before:oldPrincipal,after:newPrincipal}]}));
  }
  db.exec('COMMIT');
  console.log(mode?'绑定检查与迁移已完成':'仅预览。确认公司、员工账号及备份后使用 --apply 执行。');
}finally{db.close();}
