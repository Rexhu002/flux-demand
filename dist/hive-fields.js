'use strict';
// Legacy boards store positional field IDs. Keep those IDs when editing an existing definition.
globalThis.HiveFields=(()=>{
  const idPattern=/^hive-[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
  const field=/^[a-zA-Z_][a-zA-Z_0-9]{0,63}$/;
  function fields(def){return [...def.dimensions,...def.metrics.map(m=>m.field)];}
  function key(def,name){
    if(Object.hasOwn(def.keys||{},name))return def.keys[name];
    const i=def.dimensions.indexOf(name);
    return i>=0?'d'+i:'m'+def.metrics.findIndex(m=>m.field===name);
  }
  function decorate(def,input,previous){
    const keys={},labels={},units={};
    for(const name of fields(def)){
      if(!field.test(name)||name==='__proto__')throw Error('字段名无效');
      const dim=def.dimensions.includes(name),prefix=dim?'d':'m';
      const existing=previous&&fields(previous).includes(name)&&previous.dimensions.includes(name)===dim;
      const value=previous?(existing?key(previous,name):prefix+'f_'+name):key(input,name);
      if(!(new RegExp('^'+prefix+'(?:[0-9]|1[01])$').test(value)||value===prefix+'f_'+name)||Object.values(keys).includes(value))throw Error('数据集字段标识无效');
      keys[name]=value;
      for(const [source,target,max] of [[input.labels,labels,60],[input.units,units,16]]){
        if(!source||!Object.hasOwn(source,name))continue;
        if(typeof source[name]!=='string'||source[name].length>max)throw Error('字段显示名或单位过长');
        if(source[name].trim())target[name]=source[name].trim();
      }
    }
    const retired=new Map();
    for(const [id,label] of Object.entries((previous||input).retiredLabels||{})){
      if(/^[dm](?:[0-9]|1[01]|f_[A-Za-z_][A-Za-z0-9_]{0,63})$/.test(id)&&typeof label==='string'&&label.length<=64)retired.set(id,label);
    }
    if(previous)for(const name of fields(previous))retired.set(key(previous,name),previous.labels?.[name]||name);
    for(const id of Object.values(keys))retired.delete(id);
    const retiredLabels=Object.fromEntries([...retired].slice(-128));
    return {...def,keys,labels,units,...(retired.size?{retiredLabels}:{})};
  }
  function portable(input){
    if(!input||!idPattern.test(input.id)||typeof input.name!=='string'||!input.name.trim()||input.name.length>60||
      typeof input.table!=='string'||input.table.split('.').length!==2||!input.table.split('.').every(v=>field.test(v))||
      !field.test(input.date)||!['compact','iso'].includes(input.format)||!Array.isArray(input.dimensions)||input.dimensions.length>10||
      !Array.isArray(input.metrics)||!input.metrics.length||input.metrics.length>12||
      !input.metrics.every(m=>m&&['sum','avg','min','max'].includes(m.agg))||
      new Set([...fields(input),input.date]).size!==fields(input).length+1)throw Error('Hive 数据集定义无效');
    const {id,name,table,date,format,dimensions}=input;
    return decorate({id,name,table,date,format,dimensions:[...dimensions],metrics:input.metrics.map(({field,agg})=>({field,agg}))},input);
  }
  function equivalent(a,b){return JSON.stringify(portable(a))===JSON.stringify(portable(b));}
  return {key,decorate,portable,equivalent,idPattern};
})();
