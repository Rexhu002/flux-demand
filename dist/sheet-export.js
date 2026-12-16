'use strict';

// Offline OOXML export. Only our column descriptors select numeric types.
// In particular, external labels are always inline strings, never formulae or URLs.
const sheetExport=(()=>{
  const mime='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  const xml='<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const format={text:0,header:1,number:2,percent:3,change:4,day:5,integer:6,points:7};
  function escapeXml(value){
    return String(value).replace(/[^\u0009\u000A\u000D\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu,'')
      .replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&apos;');
  }
  const styles=xml+'<styleSheet xmlns="'+ns+'">'+
    '<numFmts count="4"><numFmt numFmtId="164" formatCode="#,##0.00"/><numFmt numFmtId="165" formatCode="[Red]+0.00%;[Green]-0.00%;0.00%"/>'+
    '<numFmt numFmtId="166" formatCode="yyyy-mm-dd"/><numFmt numFmtId="167" formatCode="[Red]+0.00&quot; pp&quot;;[Green]-0.00&quot; pp&quot;;0.00&quot; pp&quot;"/></numFmts>'+
    '<fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Microsoft YaHei"/></font></fonts>'+
    '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF186554"/><bgColor indexed="64"/></patternFill></fill></fills>'+
    '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>'+
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'+
    '<cellXfs count="8">'+[0,0,164,10,165,166,3,167].map((id,i)=>
      '<xf numFmtId="'+id+'" fontId="'+(i===1?1:0)+'" fillId="'+(i===1?2:0)+'" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1" applyFill="1" applyFont="1"><alignment vertical="center" '+
      (i===0?'wrapText="1"':'horizontal="center"')+'/></xf>').join('')+
    '</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

  function col(n){
    let label='';
    for(n++;n;n=Math.floor(n/26)){n--;label=String.fromCharCode(65+n%26)+label;}
    return label;
  }
  // Date and metric cells retain their underlying values for Excel pivot tables.
  function cell(v,kind,pos){
    if(v==null||v===''||typeof v==='number'&&!Number.isFinite(v))return '';
    if(kind==='day'&&/^\d{4}-\d\d-\d\d$/.test(v)){
      const epoch=Date.parse(v+'T00:00:00Z');
      if(Number.isFinite(epoch)&&new Date(epoch).toISOString().startsWith(v))v=epoch/86400000+25569;
    }
    if(kind!=='text'&&Number.isFinite(v)&&Object.hasOwn(format,kind))
      return '<c r="'+pos+'" s="'+format[kind]+'"><v>'+v+'</v></c>';
    const text=String(v);
    if(text.length>32767)throw Error('存在超过 Excel 单元格长度限制的文字，请缩小导出范围。');
    return '<c r="'+pos+'" s="'+(kind==='header'?1:0)+'" t="inlineStr"><is><t xml:space="preserve">'+
      escapeXml(text.replace(/_x[0-9a-f]{4}_/gi,m=>'_x005F_'+m.slice(1)))+'</t></is></c>';
  }
  function worksheet({columns,rows,freeze=1,filter=true}){
    const letters=columns.map((_,i)=>col(i)),end=letters.at(-1)+(rows.length+1);
    const line=(values,r)=>'<row r="'+r+'"'+(r===1?' ht="30" customHeight="1"':'')+'>'+values.map((v,i)=>{
      const kind=r===1?'header':columns[i][1]||'text';
      const raw=Array.isArray(v)?v:[v,kind];
      return cell(raw[0],raw[1],letters[i]+r);
    }).join('')+'</row>';
    return xml+'<worksheet xmlns="'+ns+'"><dimension ref="A1:'+end+'"/><sheetViews><sheetView workbookViewId="0" showGridLines="1">'+
      '<pane '+(freeze?'xSplit="'+freeze+'" ':'')+'ySplit="1" topLeftCell="'+col(freeze)+'2" activePane="'+(freeze?'bottomRight':'bottomLeft')+'" state="frozen"/></sheetView></sheetViews>'+
      '<sheetFormatPr defaultRowHeight="22"/><cols>'+columns.map(([label,type,width],i)=>
        '<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+(width||Math.min(42,Math.max(16,String(label).length*2+6)))+'" customWidth="1"/>').join('')+'</cols>'+
      '<sheetData>'+line(columns.map(c=>c[0]),1)+rows.map((row,i)=>line(row,i+2)).join('')+'</sheetData>'+
      (filter?'<autoFilter ref="A1:'+end+'"/>':'')+'</worksheet>';
  }
  // Small ZIP store writer. No remote libraries, scripts, macros, formulae or relationships to external files.
  function archive(files){
    const parts=[],index=[],enc=new TextEncoder();
    const table=Uint32Array.from({length:256},(_,v)=>{
      for(let i=0;i<8;i++)v=v&1?(v>>>1)^0xedb88320:v>>>1;
      return v;
    });
    const header=(...fields)=>{
      const data=new Uint8Array(fields.reduce((n,v)=>n+(Array.isArray(v)?4:2),0)),view=new DataView(data.buffer);
      let pos=0;
      for(const v of fields){
        if(Array.isArray(v)){view.setUint32(pos,v[0],true);pos+=4;}
        else{view.setUint16(pos,v,true);pos+=2;}
      }
      return data;
    };
    let offset=0,size=0;
    for(const [name,source] of files){
      const path=enc.encode(name),data=enc.encode(source);
      let crc=-1;
      for(const byte of data)crc=(crc>>>8)^table[(crc^byte)&255];
      const fields=[20,0,0,0,33,[~crc],[data.length],[data.length],path.length,0];
      const entry=header([0x04034b50],...fields);
      const central=header([0x02014b50],20,...fields,0,0,0,[0],[offset]);
      parts.push(entry,path,data);index.push(central,path);
      offset+=entry.length+path.length+data.length;size+=central.length+path.length;
    }
    return new Blob([...parts,...index,header([0x06054b50],0,0,files.length,files.length,[size],[offset],0)],{type:mime});
  }
  function workbook(sheets){
    if(!sheets.length||sheets.reduce((n,s)=>n+s.rows.length*s.columns.length,0)>450000)
      throw Error('导出内容过多，请缩短日期范围或减少选中的版位。');
    const override=(path,type)=>'<Override PartName="/xl/'+path+'.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.'+type+'+xml"/>';
    const types=xml+'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'+
      override('workbook','sheet.main')+override('styles','styles')+sheets.map((_,i)=>override('worksheets/sheet'+(i+1),'worksheet')).join('')+'</Types>';
    const relations=pairs=>xml+'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+pairs.map(([type,target],i)=>
      '<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+target+'"/>').join('')+'</Relationships>';
    const book=xml+'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets>'+sheets.map((s,i)=>
      '<sheet name="'+escapeXml(s.name)+'" sheetId="'+(i+1)+'" r:id="rId'+(i+1)+'"/>').join('')+'</sheets></workbook>';
    return archive([['[Content_Types].xml',types],['_rels/.rels',relations([['officeDocument','xl/workbook.xml']])],
      ['xl/workbook.xml',book],['xl/styles.xml',styles],['xl/_rels/workbook.xml.rels',relations([...sheets.map((_,i)=>['worksheet','worksheets/sheet'+(i+1)+'.xml']),['styles','styles.xml']])],
      ...sheets.map((s,i)=>['xl/worksheets/sheet'+(i+1)+'.xml',worksheet(s)])]);
  }
  function save(filename,sheets){
    const url=URL.createObjectURL(workbook(sheets));
    const a=document.createElement('a');
    a.href=url;a.download=String(filename).replace(/[<>:"/\\|?*\x00-\x1f]/g,'-').slice(0,100)+'.xlsx';
    try{a.click();}finally{setTimeout(()=>URL.revokeObjectURL(url),30000);}
  }
  return {save,workbook};
})();
