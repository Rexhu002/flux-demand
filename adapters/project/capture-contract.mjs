// The host chooses short, shareable statements. The server always decides
// source and kind. None of the fields below imply a verified business fact.
const labels={prd:'PRD',analysis:'分析',discussion:'讨论'};
const fields={summary:'要点',hypothesis:'假设',risk:'风险',next:'建议'};
export const captureSlots=Object.freeze(Object.keys(fields));
export const captureType=type=>typeof type==='string'&&Object.hasOwn(labels,type);
export const captureRef=ref=>typeof ref==='string'&&/^(prd|analysis|discussion)-[0-9a-f]{64}$/.test(ref);
export function captureParts(parts){
  if(!parts||typeof parts!=='object'||Array.isArray(parts)||
    Object.keys(parts).some(k=>!captureSlots.includes(k)))return null;
  const selected={},seen=new Set();
  for(const key of captureSlots){
    if(!Object.hasOwn(parts,key))continue;
    const text=parts[key];
    if(typeof text!=='string'||!text.trim()||text.length>460||/[\u0000-\u001f\u007f]|https?:\/\/|[`]{3}/i.test(text))return null;
    const value=text.trim();
    if(seen.has(value))return null;
    seen.add(value);
    selected[key]=value;
  }
  return seen.size?selected:null;
}
export function captureEntry(ref,slot){
  if(!captureRef(ref)||!captureSlots.includes(slot))return null;
  const [type,key]=ref.split('-');
  return {type,slot,tag:key.slice(0,12)};
}
export function captureExcerpt(ref,slot,text){
  const {type}=captureEntry(ref,slot);
  return '【'+labels[type]+' · '+fields[slot]+'】'+text;
}
