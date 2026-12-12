'use strict';

// Compact homogeneous SID facts by column. Keep the original order and precision,
// including actual zero values. Irregular historical records use the original representation.
globalThis.FlowHomeSeries={
  // Work/reporting transport only. Never compact an editable record in storage.
  compactWorkspace(demands){
    let changed=false;
    const compact=stage=>{
      if(!Array.isArray(stage?.sidDaily)||stage.sidDaily.length<8)return;
      const series=this.pack(stage.sidDaily);
      if(series){stage.sidDaily=series;changed=true;}
    };
    for(const row of demands){
      compact(row);
      if(Array.isArray(row.segmentHistory))row.segmentHistory.forEach(compact);
    }
    return changed;
  },
  expandWorkspace(demands){
    const expand=stage=>{
      if(stage?.sidDaily&&!Array.isArray(stage.sidDaily))stage.sidDaily=this.unpack(stage.sidDaily);
    };
    for(const row of demands){
      expand(row);
      if(Array.isArray(row.segmentHistory))row.segmentHistory.forEach(expand);
    }
  },
  pack(rows){
    if(rows.length<8||rows.some(row=>!row||typeof row!=='object'||Array.isArray(row)))return null;
    const keys=Object.keys(rows[0]);
    if(rows.some(row=>Object.keys(row).length!==keys.length||keys.some(k=>!Object.hasOwn(row,k)||typeof row[k]==='object')))return null;
    const columns=keys.map(key=>{
      const values=rows.map(r=>r[key]);
      if(values.every(v=>v===values[0]))return {constant:values[0]};
      const dictionary=[...new Set(values)];
      if(dictionary.length>values.length/2)return {values};
      const ids=new Map(dictionary.map((v,i)=>[v,i])),indexes=values.map(v=>ids.get(v));
      const runs=[];
      for(const index of indexes){
        if(runs.length&&runs.at(-2)===index)runs[runs.length-1]++;
        else runs.push(index,1);
      }
      return runs.length<indexes.length/2?{dictionary,runs}:{dictionary,indexes};
    });
    return {count:rows.length,keys,columns};
  },
  unpack({count,keys,columns}){
    const rows=Array.from({length:count},()=>Object.create(null));
    columns.forEach((c,i)=>{
      const key=keys[i];
      if(c.runs){
        let pos=0;
        for(let n=0;n<c.runs.length;n+=2){
          const value=c.dictionary[c.runs[n]],end=pos+c.runs[n+1];
          while(pos<end)rows[pos++][key]=value;
        }
      }else{
        for(let n=0;n<count;n++)rows[n][key]=c.values?c.values[n]:c.indexes?c.dictionary[c.indexes[n]]:c.constant;
      }
    });
    return rows;
  }
};
