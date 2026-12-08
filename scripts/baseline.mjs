import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

export const isSha=value=>typeof value==='string' && /^[0-9a-f]{40}$/.test(value);

// Archive exports carry the upstream SHA even after company-specific edits.
// A new local git init has no upstream history and cannot establish this anchor.
export function upstreamBaseline(root){
  let stamp;
  try{stamp=readFileSync(new URL('BASELINE',root),'utf8').trim();}catch{return null;}
  if(isSha(stamp)) return stamp;
  if(stamp!=='$Format:%H$') return null;
  const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim();
  try{
    const origin=git('remote','get-url','origin');
    if(!/^(?:https:\/\/github\.com\/|git@github\.com:)Rexhu002\/flux-demand(?:\.git)?$/i.test(origin) &&
       !/^https:\/\/git\.chatgpt-team\.site\/[^/]+\/appgprj_6afe8e7285988191a8903fda20f4f95e\.git$/.test(origin)){
      // The company explicitly identifies its trusted upstream tracking ref.
      const ref=git('config','--get','flowdesk.upstreamRef');
      if(!ref.startsWith('refs/'))return null;
      return git('merge-base','HEAD',ref);
    }
    const head=git('rev-parse','HEAD');
    git('merge-base','--is-ancestor',head,'refs/remotes/origin/main');
    return head;
  }catch{return null;}
}
