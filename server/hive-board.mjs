import '../dist/hive-fields.js';
// Company credentials are supplied by the deployment; requests carry only identifiers and dates.
const hiveName=/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const hiveNumber=/^(tinyint|smallint|integer|bigint|real|double|decimal)(?:\(|$)/i;
const hiveScalar=/^(varchar|char|date|tinyint|smallint|integer|bigint|real|double|decimal|boolean)(?:\(|$)/i;
const hiveError=(status,message)=>Object.assign(new Error(message),{status});
function hiveConnection(env,company){
  const all=JSON.parse(env.FLOWDESK_HIVE_CONNECTIONS||'{}');
  if(!Object.hasOwn(all,company))return null;
  const c=all[company],url=new URL(c.url);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||!hiveName.test(c.catalog)||!Array.isArray(c.schemas)||!c.schemas.length||!c.schemas.every(s=>hiveName.test(s)))throw Error('invalid connection');
  return {...c,origin:url.origin};
}
function hiveTable(conn,table){
  if(typeof table!=='string')throw hiveError(400,'请输入库名.表名');
  const parts=table.split('.');
  if(parts.length!==2||!parts.every(v=>hiveName.test(v))||!conn.schemas.includes(parts[0]))throw hiveError(400,'请选择已授权库中的表，格式为 库名.表名');
  return [conn.catalog,...parts].map(k=>'"'+k+'"').join('.');
}
async function hiveStatement(conn,sql,limit,fetcher){
  const headers={'X-Trino-User':conn.user||'flowdesk','Content-Type':'text/plain'};
  if(conn.token)headers.Authorization='Bearer '+conn.token;
  let url=conn.origin+'/v1/statement',first=true;
  const rows=[],signal=AbortSignal.timeout(30000);
  while(url){
    if(new URL(url).origin!==conn.origin)throw hiveError(502,'Trino 返回了不匹配的协调器地址');
    const response=await fetcher(url,{method:first?'POST':'GET',body:first?sql:undefined,headers,signal,redirect:'error'});
    if(!response.ok)throw hiveError(502,'Trino 请求失败，请检查连接和表的读取权限');
    const page=await response.json();
    if(page.error)throw hiveError(422,'Trino 未能执行查询，请检查表名、字段类型和读取权限');
    for(const row of page.data||[]){rows.push(row);if(rows.length>limit)throw hiveError(422,'返回的分组过多，请缩短日期范围或减少维度');}
    first=false;url=page.nextUri;
  }
  return rows;
}
async function hiveSchema(conn,table,fetcher){
  const rows=await hiveStatement(conn,'SHOW COLUMNS FROM '+hiveTable(conn,table),1500,fetcher);
  return rows.filter(([name,type])=>hiveName.test(name)&&hiveScalar.test(type)).map(([name,type])=>({name,type,numeric:hiveNumber.test(type)}));
}
function hiveDefinition(input,fields){
  const {name,table,date,format,dimensions,metrics}=input,columns=new Map(fields.map(f=>[f.name,f]));
  if(typeof name!=='string'||!name.trim()||name.trim().length>60||!columns.has(date)||!['iso','compact'].includes(format)||
    !Array.isArray(dimensions)||dimensions.length>10||new Set(dimensions).size!==dimensions.length||dimensions.some(k=>k===date||!columns.has(k))||
    !Array.isArray(metrics)||!metrics.length||metrics.length>12||metrics.some(m=>!m||!columns.get(m.field)?.numeric||m.field===date||dimensions.includes(m.field)||!['sum','avg','min','max'].includes(m.agg))||
    new Set(metrics.map(m=>m.field)).size!==metrics.length)throw hiveError(400,'请检查数据集名称、日期列、维度和数值指标');
  return {name:name.trim(),table,date,format,dimensions,metrics:metrics.map(({field,agg})=>({field,agg}))};
}
function hiveDay(s){return typeof s==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s);}
async function hiveBoardRows(conn,def,start,end,fetcher){
  if(!hiveDay(start)||!hiveDay(end)||start>end||Date.parse(end)-Date.parse(start)>365*864e5)throw hiveError(400,'请选择不超过 366 天的有效日期范围');
  const cols=[def.date,...def.dimensions].map(k=>'"'+k+'"'),date='CAST('+cols[0]+' AS VARCHAR)';
  const bound=s=>def.format==='compact'?s.replaceAll('-',''):s;
  const sql='SELECT '+[date,...cols.slice(1),...def.metrics.flatMap(m=>[(m.agg==='avg'?'sum':m.agg)+'("'+m.field+'")','count("'+m.field+'")'])].join(', ')+
    ' FROM '+hiveTable(conn,def.table)+' WHERE '+date+" BETWEEN '"+bound(start)+"' AND '"+bound(end)+"' GROUP BY "+cols.map((_,i)=>i+1).join(', ')+' LIMIT 5001';
  const rows=await hiveStatement(conn,sql,5000,fetcher);
  return rows.map(values=>{
    let day=String(values[0]);if(def.format==='compact')day=day.replace(/^(\d{4})(\d{2})(\d{2})$/,'$1-$2-$3');
    if(!hiveDay(day)||day<start||day>end)throw hiveError(422,'日期列与所选日期格式不符');
    return {date:day,dims:values.slice(1,cols.length).map(v=>v==null?'（空）':String(v)),metrics:def.metrics.map((_,i)=>{
      const v=values[cols.length+2*i],n=Number(values[cols.length+2*i+1]);
      if(!Number.isSafeInteger(n)||n<0||n&&(!Number.isFinite(Number(v))||v==null))throw hiveError(422,'指标包含无效数值');
      return [v==null?null:Number(v),n];
    })};
  });
}
export async function hiveBoardApi(request,db,env,company,fetcher=fetch){
  const send=(value,status=200)=>Response.json(value,{status,headers:{'Cache-Control':'no-store'}});
  try{
    const conn=hiveConnection(env,company);
    if(request.method==='GET'){
      const {results}=await db.prepare('SELECT payload FROM hive_board_datasets WHERE company_id=? ORDER BY name').bind(company).all();
      return send({datasets:results.map(r=>JSON.parse(r.payload)),configured:!!conn,schemas:conn?.schemas||[]});
    }
    if(request.method!=='POST')return send({error:'不支持的请求'},405);
    if(!request.headers.get('content-type')?.startsWith('application/json'))return send({error:'需要 JSON 请求'},415);
    if(!conn)return send({error:'当前公司尚未配置 Hive 查询连接。请在服务器配置 FLOWDESK_HIVE_CONNECTIONS 后重试。'},503);
    const input=await request.json();
    if(input.action==='schema')return send({fields:await hiveSchema(conn,input.table,fetcher)});
    if(input.action==='compare'){
      if(!HiveFields.idPattern.test(input.id)||!hiveDay(input.day))return send({error:'请选择已保存的数据集和对账日期'},400);
      const {results}=await db.prepare('SELECT payload FROM hive_board_datasets WHERE company_id=? AND id=?').bind(company,input.id).all();
      if(!results.length)return send({error:'当前公司没有此数据集'},404);
      const old=JSON.parse(results[0].payload);
      if((old.revision||0)!==input.revision)return send({error:'原数据集已更新，请重新打开配置'},409);
      const next=hiveDefinition(input.definition,await hiveSchema(conn,input.definition.table,fetcher));
      const metric=old.metrics.find(m=>m.field===input.field&&next.metrics.some(n=>n.field===m.field&&n.agg===m.agg));
      if(!metric)return send({error:'请选择两表中字段和聚合方式相同的指标'},400);
      const compare=async def=>{
        const rows=await hiveBoardRows(conn,{...def,dimensions:[],metrics:[metric]},input.day,input.day,fetcher);
        const [value,count]=rows[0]?.metrics[0]||[null,0];
        return count?(metric.agg==='avg'?value/count:value):null;
      };
      const [before,after]=await Promise.all([compare(old),compare(next)]);
      return send({day:input.day,field:metric.field,agg:metric.agg,before,after});
    }
    if(['create','update','restore'].includes(input.action)){
      const restoring=input.action==='restore',editing=input.action==='update';
      const items=restoring?input.datasets:[input];
      if(!Array.isArray(items)||!items.length||items.length>100)return send({error:'每次可恢复 1–100 个数据集'},400);
      const statements=[],savedDefs=[];
      for(const item of items){
        const id=input.action==='create'?'hive-'+crypto.randomUUID():item.id;
        if(!HiveFields.idPattern.test(id))return send({error:'数据集编号无效'},400);
        const {results}=await db.prepare('SELECT payload FROM hive_board_datasets WHERE company_id=? AND id=?').bind(company,id).all();
        const old=results.length?JSON.parse(results[0].payload):null;
        if(editing&&(!old||Number(input.revision||0)!==(old.revision||0)))return send({error:'数据集已更新，请刷新后重新编辑'},409);
        const definition=hiveDefinition(item,await hiveSchema(conn,item.table,fetcher));
        let def;
        try{def=HiveFields.decorate({...definition,id},restoring?item:{...definition,labels:item.labels,units:item.units},editing?old:null);}
        catch(e){return send({error:e.message},400);}
        if(restoring&&old){
          if(!HiveFields.equivalent(old,def))return send({error:'已存在不同配置的数据集：'+def.name},409);
          savedDefs.push(old);continue;
        }
        def.revision=editing?(old.revision||0)+1:1;
        const json=JSON.stringify(def);
        if(editing)statements.push(db.prepare('UPDATE OR IGNORE hive_board_datasets SET name=?,payload=? WHERE company_id=? AND id=? AND payload=?').bind(def.name,json,company,id,results[0].payload));
        else statements.push(db.prepare('INSERT INTO hive_board_datasets(company_id,id,name,payload) VALUES (?,?,?,?)').bind(company,id,def.name,json));
        savedDefs.push(def);
      }
      try{
        const changes=statements.length?await db.batch(statements):[];
        if(changes.some(x=>!x.meta.changes))return send({error:'同名数据集或版本冲突，请刷新后重试'},409);
      }catch(e){if(/unique|constraint/i.test(e.message))return send({error:'数据集编号或名称冲突，已有配置已保留'},409);throw e;}
      return restoring?send({datasets:savedDefs}):send(savedDefs[0],editing?200:201);
    }
    if(input.action==='read'){
      if(typeof input.id!=='string')return send({error:'缺少数据集编号'},400);
      const {results}=await db.prepare('SELECT payload FROM hive_board_datasets WHERE company_id=? AND id=?').bind(company,input.id).all();
      if(!results.length)return send({error:'当前公司没有此数据集'},404);
      const def=JSON.parse(results[0].payload),ops=input.ops??{};
      const revision=def.revision||0;
      if(input.revision!==undefined&&input.revision!==revision)
        return send({code:'DATASET_CHANGED',error:'数据集已更新，请重新加载字段后再查询。'},409);
      if(typeof ops!=='object'||Array.isArray(ops)||Object.entries(ops).some(([field,op])=>!def.metrics.some(m=>m.field===field)||!['sum','avg','min','max','count'].includes(op)))return send({error:'指标聚合方式无效'},400);
      def.metrics=def.metrics.map(m=>Object.hasOwn(ops,m.field)?{...m,agg:ops[m.field]}:m);
      const rows=await hiveBoardRows(conn,def,input.start,input.end,fetcher);
      const through=rows.reduce((day,r)=>r.date>day?r.date:day,'')||null;
      await db.batch([db.prepare(`INSERT INTO source_read_health VALUES(?,?,?,?) ON CONFLICT(company,source) DO UPDATE SET
        success_at=excluded.success_at,through_day=coalesce(max(through_day,excluded.through_day),excluded.through_day,through_day)`)
        .bind(company,def.id+'/'+def.revision,new Date().toISOString(),through)]);
      return send({rows,revision,
        dimensions:def.dimensions.map(field=>HiveFields.key(def,field)),
        metrics:def.metrics.map(m=>HiveFields.key(def,m.field))});
    }
    return send({error:'未知操作'},400);
  }catch(e){return send({error:e.status?e.message:e instanceof SyntaxError?'配置或 JSON 格式无效':'无法读取 Hive，请核对服务器连接或缩短查询范围'},e.status||502);}
}
