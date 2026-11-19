'use strict';

const poolLabels = {title:'需求名称', cat:'策略方向', priority:'优先级', rank:'绝对优先级', state:'状态', owner:'负责人'};

function byPoolRank(a,b) {
  const savedRank = row => Number.isSafeInteger(row.rank) && row.rank > 0 ? row.rank : Infinity;
  return savedRank(a)-savedRank(b) || prs.indexOf(a.priority)-prs.indexOf(b.priority)
    || b.updated.localeCompare(a.updated) || b.id-a.id;
}

// With no requested move, preserve valid relative order and append unranked records.
function rankPool(records, moveId, position) {
  const active = records.filter(r=>!r.archived).sort(byPoolRank);
  if (position !== undefined) {
    const index = active.findIndex(r=>r.id===moveId);
    if (index >= 0) active.splice(position-1,0,active.splice(index,1)[0]);
  }
  const positions = new Map(active.map((r,i)=>[r.id,i+1]));
  return records.map(r=>{
    const rank = positions.get(r.id) ?? null;
    return r.rank===rank ? r : {...r,rank};
  });
}

function validRank(value, max) {
  return /^[1-9]\d*$/.test(String(value)) && Number(value)<=max;
}

function rankField(r) {
  if (r?.archived) return '';
  const max = rows.filter(row=>!row.archived).length + (r?0:1);
  return '<label class="field">绝对优先级<input name="rank" type="number" min="1" max="'+max+'" step="1" required value="'+(r?.rank??max)+'"></label>';
}

function cellButton(r, field, html) {
  return '<span class="editable"><button type="button" class="cell-value '+field+'-value" data-field="'+field+
    '" title="编辑'+poolLabels[field]+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+html+'</button></span>';
}

function selectCell(r, field, options, html) {
  return '<label class="cell-select '+field+'-select">'+html+'<select data-quick-select="'+field+'" title="'+esc(r[field])+'" aria-label="编辑'+poolLabels[field]+'：'+esc(r[field])+'">'+
    options.map(v=>'<option '+(v===r[field]?'selected':'')+'>'+esc(v)+'</option>').join('')+'</select></label>';
}

function poolTable(data) {
  const updated = view.nav==='已归档'||view.order==='updated';
  const head=poolColumns.map(column=>{
    const {field,label}=column;
    const sorted=field==='rank'||field==='updated', active=field===(updated?'updated':'rank');
    const order=active?(updated?'descending':'ascending'):'none';
    const caption=sorted?'<button class="sort-field" data-sort="'+field+'">'+label+(active?(updated?' ↓':' ↑'):'')+'</button>':field==='actions'?'':label;
    return '<th scope="col" '+(sorted?'aria-sort="'+order+'"':'')+'>'+caption+poolResizeHandle(column)+'</th>';
  }).join('');
  const body = data.map(r=>{
    const colors = catColors[cats.indexOf(r.cat)];
    const title = cellButton(r,'title',esc(r.title));
    const category = selectCell(r,'cat',cats,esc(r.cat));
    const name = '<div class="requestname"><button class="tile" data-id="'+r.id+'" aria-label="打开需求详情" style="'+tint(colors)+'">'+icon(colors[2])+'</button><div>'+title+
      '<div class="meta"><button data-id="'+r.id+'" class="code req-code">AD-'+r.id+'</button><i></i>'+category+'</div></div></div>';
    const priority = selectCell(r,'priority',prs,pill(r.priority,prs,prColors,true));
    const rank = r.archived ? '—' : cellButton(r,'rank','<span class="rank-number">#'+r.rank+'</span>');
    const status = selectCell(r,'state',states,pill(r.state,states,stateColors));
    const owner = cellButton(r,'owner','<span class="owner">'+avatar(r.owner)+esc(r.owner)+'</span>');
    return '<tr data-id="'+r.id+'"><td>'+name+'</td><td>'+priority+'</td><td>'+rank+'</td><td>'+status+'</td><td>'+owner+'</td><td class="date">'+displayDate(r.updated)+'</td><td><button class="more iconbtn" data-id="'+r.id+'" aria-label="查看需求详情">'+icon('more')+'</button></td></tr>';
  }).join('') || '<tr><td colspan="7" class="empty">没有符合条件的需求</td></tr>';
  const columns='<colgroup>'+poolColumns.map(c=>'<col class="'+c.field+'-col">').join('')+'</colgroup>';
  const widths=Array.from(poolWidths,([field,width])=>'--width-'+field+':'+width+'px').join(';');
  return '<div class="tablewrap"><table class="demand-table" style="'+widths+'">'+columns+'<thead><tr>'+head+'</tr></thead><tbody>'+body+'</tbody></table></div>';
}

function quickSave(id,field,raw,previous) {
  const value = String(raw).trim();
  const stored = localStorage.getItem(key);
  const current = stored ? rankPool(readDemands(stored)) : rows;
  const row = current.find(r=>r.id===id);
  if (!row || String(row[field])!==String(previous)) {
    rows=current; render(); toast('该字段已更新，请核对后再编辑'); return;
  }
  const max=current.filter(r=>!r.archived).length;
  if ((field==='rank' && (row.archived||!validRank(value,max))) || !value) {
    toast(field==='rank'?'请输入 1 至 '+max+' 的整数名次':'请填写'+poolLabels[field]); return;
  }
  const choices={priority:prs,state:states,cat:cats}[field];
  if (choices && !choices.includes(value)) return;
  if (String(row[field])===value) { render(); return; }
  const now=new Date().toISOString();
  const log=poolLabels[field]+'由「'+row[field]+'」调整为「'+value+'」';
  const updated=current.map(r=>r.id!==id?r:{...r,[field]:field==='rank'?r.rank:value,updated:now,logs:[...r.logs,{at:now,text:log}]});
  const next=field==='rank'?rankPool(updated,id,Number(value)):updated;
  const concurrent = field==='state' && stored && stored!==JSON.stringify(rows);
  if (!save(next)) {
    const select=document.querySelector('tr[data-id="'+id+'"] [data-quick-select="state"]');
    if (field==='state' && select) select.value=row.state;
    return;
  }
  if (field==='rank' && view.order!=='updated') {
    const index=filtered().findIndex(r=>r.id===id);
    if (index>=0) view.page=Math.floor(index/per)+1;
  }
  if (field==='state' && !concurrent) refreshDemandState(id);
  else render();
  toast(poolLabels[field]+'已保存');
}

let activeCell = null;
function closeCell() {
  if (activeCell?.host.isConnected) activeCell.host.innerHTML=activeCell.html;
  activeCell=null;
}

function openCell(button) {
  closeCell();
  const field=button.dataset.field, id=Number(button.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id), host=button.closest('.editable');
  if (!row || !host) return;
  activeCell={id,field,previous:row[field],host,html:host.innerHTML};
  const max=rows.filter(r=>!r.archived).length;
  const attrs=field==='rank'?'type="number" min="1" max="'+max+'" step="1"':'type="text" maxlength="'+(field==='title'?100:30)+'"';
  host.innerHTML='<form class="cell-form"><input required '+attrs+' aria-label="'+poolLabels[field]+'" value="'+esc(row[field])+'"><button type="submit" title="保存" aria-label="保存">✓</button><button type="button" data-cancel-cell title="取消" aria-label="取消">×</button></form>';
  const input=host.querySelector('input');input.focus();input.select();
}

document.addEventListener('submit',event=>{
  if (!event.target.matches('.cell-form') || !activeCell) return;
  event.preventDefault();
  const {id,field,previous}=activeCell;
  const input=event.target.querySelector('input');
  if (!input.value.trim()) {input.setCustomValidity('请填写'+poolLabels[field]);input.reportValidity();return;}
  quickSave(id,field,input.value,previous);
});
document.addEventListener('input',event=>{
  if(event.target.closest('.cell-form')) event.target.setCustomValidity('');
});
document.addEventListener('keydown',event=>{
  if(event.key==='Escape' && event.target.closest('.cell-form')) {
    const host=activeCell?.host;
    closeCell();host?.querySelector('button')?.focus();
  }
});
document.addEventListener('change',event=>{
  const field=event.target.dataset.quickSelect;
  if (!field) return;
  const id=Number(event.target.closest('tr').dataset.id);
  const row=rows.find(r=>r.id===id);
  if(row) quickSave(id,field,event.target.value,row[field]);
});
