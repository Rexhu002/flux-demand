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
try{
  db.exec(mode?'BEGIN IMMEDIATE':'BEGIN');
  if(company!=='default'&&!db.prepare('SELECT 1 FROM company_profiles WHERE id=?').get(company))
    throw Error('公司空间不存在');
  const count=table=>db.prepare('SELECT count(*) n FROM '+table+' WHERE company_id=? AND principal=?').get(company,oldPrincipal).n;
  const bots=db.prepare("SELECT * FROM im_bot_settings WHERE company_id=? AND issuer='local' AND subject='owner'").all(company);
  const summary={company,from:'local/owner',to:'company-sso/'+target,demandOwnership:count('demand_visibility'),
    reminders:count('assistant_focus'),bots:bots.length};
  console.log(JSON.stringify(summary));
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
