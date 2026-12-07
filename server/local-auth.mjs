import {randomBytes,createHash,timingSafeEqual} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,linkSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';

export function secretMatches(a,b){
  if(!a||!b)return false;
  const digest=s=>createHash('sha256').update(s).digest();
  return timingSafeEqual(digest(a),digest(b));
}

export function storedLocalSecret(directory,name){
  mkdirSync(directory,{recursive:true});
  const file=join(directory,name);
  try{return readFileSync(file,'utf8').trim();}catch(error){if(error.code!=='ENOENT')throw error;}
  const temp=file+'.'+randomBytes(8).toString('hex');
  writeFileSync(temp,randomBytes(32).toString('base64url')+'\n',{mode:0o600,flag:'wx'});
  try{linkSync(temp,file);}catch(error){if(error.code!=='EEXIST')throw error;}finally{unlinkSync(temp);}
  return readFileSync(file,'utf8').trim();
}

export function localAuthenticator(env,directory){
  // In proxy mode only the authenticated proxy can supply a trusted subject.
  if(env.FLOWDESK_PROXY_KEY){
    return {basic:false,identify(headers){
      if(!secretMatches(headers.get('x-flowdesk-proxy-key'),env.FLOWDESK_PROXY_KEY))return null;
      const subject=headers.get('x-flowdesk-subject');
      return subject?{issuer:'company-sso',subject,owner:subject===env.FLOWDESK_OWNER_SUBJECT}:null;
    }};
  }
  if(env.FLOWDESK_MEMBERS||env.FLOWDESK_OWNER_SUBJECT)throw Error('配置公司 SSO 身份时必须设置 FLOWDESK_PROXY_KEY。');
  const password=env.FLOWDESK_OWNER_PASSWORD||storedLocalSecret(directory,'owner-password');
  if(!password)throw Error('请配置有效的本地管理员密码。');
  return {basic:true,identify(headers){
    const auth=headers.get('authorization')||'';
    if(!auth.startsWith('Basic '))return null;
    const value=Buffer.from(auth.slice(6),'base64').toString('utf8');
    return secretMatches(value,'owner:'+password)?{issuer:'local',subject:'owner',owner:true}:null;
  }};
}
