/* 国内 MES 离线交互界面 */
(() => {
  'use strict';
  const root=document.getElementById('app'),dialog=document.getElementById('dialog'),notice=document.getElementById('notice'),file=document.getElementById('snapshot-file');
  const HOME='@home',catalog=Array.isArray(window.MES_CATALOG)?window.MES_CATALOG:[];
  const arr=v=>Array.isArray(v)?v:[];
  const rowDetails = window.MESRowDetails;
  const str=v=>v==null?'':typeof v==='object'?String(v.label??v.text??v.value??''):String(v);
  const names=v=>arr(v).map(str).filter(Boolean);
  const uniq=v=>[...new Set(v.filter(x=>x!==''&&x!=null))];
  const norm=s=>str(s).replace(/[\s_:：()（）-]/g,'').toLowerCase();
  const sensitive=c=>/密码|口令|密钥|密码散列|password|secret|access.?token/i.test(c);
  const val=(c,v)=>sensitive(c)&&v?'••••••':str(v);
  let pages=new Map(),groups=new Map(),states=new Map(),records={},snapshotCount=0,changes=[];
  let path=HOME,tabs=[HOME],expanded=new Set(),collapsed=innerWidth<=720,menuText='',navEl,tabEl,main,chip,clock;
  function node(tag,cls='',text){const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
  function button(label,cls,click,title){const b=node('button',cls,label);b.type='button';b.onclick=click;if(title){b.title=title;b.setAttribute('aria-label',title);}return b;}
  function textInput(value='',hint=''){const e=node('input','input');e.type='text';e.value=str(value);e.placeholder=hint;return e;}
  function dropdown(values,current,placeholder){const d=node('select','input');if(placeholder!=null)d.add(new Option(placeholder,''));for(const k of uniq(values))d.add(new Option(k,k));d.value=current||'';return d;}
  function tip(message){clearTimeout(clock);notice.textContent=message;clock=setTimeout(()=>{notice.textContent='';},3500);}
  function show(title,content,actions=[],closeLabel='关闭'){
    delete dialog.dataset.placement;
    const h=node('div','dlg-head'),t=node('h2','',title);t.id='dialog-title';h.append(t,button('×','icon-btn',()=>dialog.close(),'关闭'));
    const body=node('div','dlg-body');body.append(content);const foot=node('div','modal-actions');foot.append(...actions,button(closeLabel,'btn',()=>dialog.close()));
    dialog.replaceChildren(h,body,foot);if(!dialog.open)dialog.showModal();else body.scrollTop=0;
  }
  function infoPairs(fields){const dl=node('dl','keyvals');for(const item of arr(fields)){
    if(!Array.isArray(item)||!item[0])continue;const pair=node('div');pair.append(node('dt','',str(item[0])),node('dd','',val(item[0],item[1])||'—'));dl.append(pair);
  }return dl;}
  function validate(snapshot){
    if(!snapshot||typeof snapshot.pages!=='object'||!snapshot.pages||Array.isArray(snapshot.pages))throw Error('快照必须包含 pages 对象');
    for(const p of Object.values(snapshot.pages)){
      if(!p||typeof p!=='object'||Array.isArray(p))throw Error('页面格式无效');
      if(p.tables!=null&&!Array.isArray(p.tables))throw Error('表格格式无效');
      for(const t of arr(p.tables)){
        if(!t||!Array.isArray(t.columns)||!Array.isArray(t.rows)||t.rows.some(row=>row===null||typeof row!=='object'))throw Error('表头或记录格式无效');
      }
      if(p.panels!=null&&(!Array.isArray(p.panels)||p.panels.some(s=>typeof s!=='string'&&(!s||typeof s!=='object'||s.fields!=null&&!Array.isArray(s.fields)))))throw Error('字段面板格式无效');
    }
  }
  function install(snapshot){
    validate(snapshot);const raw=snapshot.pages, supplied=Object.entries(raw),used=new Set(),next=new Map(),sections=new Map();
    function register(group,title,key,schema,record){const p={group,title,key,schema,record};next.set(key,p);if(!sections.has(group))sections.set(group,[]);sections.get(group).push(p);}
    for(const g of catalog)for(const s of arr(g.pages)){
      const key=s.path||g.group+'/'+s.title;
      const entry=Object.hasOwn(raw,key)?[key,raw[key]]:supplied.find(([k,v])=>!used.has(k)&&norm(v.group||k.split('/')[0])===norm(g.group)&&norm(v.title||k.split('/').pop())===norm(s.title));
      if(entry)used.add(entry[0]);register(g.group,s.title,key,s,entry?.[1]);
    }
    for(const [k,p] of supplied)if(!used.has(k)&&k!=='主页/主页')register(p.group||k.split('/')[0],p.title||k.split('/').at(-1),k,{},p);
    pages=next;groups=sections;records=raw;snapshotCount=supplied.filter(([key])=>key!=='主页/主页').length;states=new Map();changes=[];
  }
  function tablesFor(p){
    const scoped=rowDetails.recordScoped(p);
    const sections=scoped?[]:arr(p.schema.sections);
    const source=arr(p.record?.tables);
    const out=(scoped?source.slice(0,1):source).map((raw,i)=>{
      const t=i===0?rowDetails.listProjection(raw,p.schema,p.record):raw;
      const cols=arr(t.columns).map(str);
      const k=sections.find(s=>s.columns?.length&&names(s.columns).join('|')===cols.join('|'));
      const title=str(t.title)||k?.title||(i===0?p.title:str(arr(p.record.groups)[i-1])||'表格 '+(i+1));
      return {title,cols,rows:t.rows,sourceCols:raw.columns,actions:names(i?t.actions:p.record.actions),total:i?t.total:p.record.total,captured:true};
    });
    if(!out.length&&arr(p.schema.columns).length)out.push({title:p.title,cols:p.schema.columns,rows:[],actions:names(p.schema.actions),captured:false});
    for(const s of sections)if(arr(s.columns).length&&!out.some(t=>norm(t.title)===norm(s.title)||t.cols.join('|')===s.columns.join('|')))out.push({title:s.title,cols:s.columns,rows:[],actions:names(s.actions),captured:false});
    return out;
  }
  const batchList=p=>['生产管理/生产批次','外箱管理/外箱批次','外箱管理/外袋批次'].includes(p.key);
  function state(p){if(!states.has(p.key))states.set(p.key,{tables:tablesFor(p),table:0,page:1,limit:p.key==='产品管理/产品列表'?50:batchList(p)?5:20,criteria:[],draft:null,search:'',selected:null,hidden:new Map(),edits:new Map(),adds:new Map(),seq:0});return states.get(p.key);}
  function readPath(){try{return decodeURIComponent(location.hash.slice(1));}catch{return '';}}
  function initialPage(requested, preferred){
    if(requested===HOME||pages.has(requested))return requested;
    return pages.has(preferred)?preferred:HOME;
  }
  function openPage(k,write=true){if(k!==HOME&&!pages.has(k))k=HOME;path=k;if(!tabs.includes(k))tabs.push(k);if(pages.has(k))expanded.add(pages.get(k).group);
    if(innerWidth<=720)collapsed=true;if(write&&readPath()!==k)location.hash=encodeURIComponent(k);render();main.scrollTop=0;
  }
  function shell(){
    const header=node('header','topbar'),brand=button('','brand',()=>openPage(HOME),'MES 首页'),mark=node('span','brand-mark');
    mark.append(node('i'),node('i'));brand.append(mark,node('span','','MES'));
    const toggle=button('»','top-btn nav-toggle',()=>{collapsed=!collapsed;root.classList.toggle('folded',collapsed);navigation();},'展开或折叠菜单');
    const actions=node('div','top-actions');chip=button('▤','top-btn',showInfo,'快照信息与载入');
    actions.append(chip,button('⛶','top-btn',()=>{const action=document.fullscreenElement?document.exitFullscreen():root.requestFullscreen?.();Promise.resolve(action).catch(()=>tip('浏览器未进入全屏'));},'全屏'),button('⌂','top-btn',()=>openPage(HOME),'主页'));
    header.append(brand,toggle,actions);
    const aside=node('aside','sidebar'),account=node('div','side-account');
    account.append(node('span','account-icon','人'),node('span','account-text','MES'));
    navEl=node('nav');aside.append(navEl,account);tabEl=node('div','tabbar');main=node('main','workspace');root.replaceChildren(header,aside,tabEl,main);render();
  }
  function navigation(){
    const icons={'权限管理':'⚿','生产车间大屏':'▣','车间报表管理':'▧','追溯':'⌘','基础模块':'▤','产品管理':'⬢','测试管理':'▧','生产管理':'⚙','维修管理':'▣','工序管理':'▦','基础设备':'▤','标签模板管理':'▱','工厂日志管理':'▤','外箱管理':'⬡','SOP管理':'▥','计划管理':'▥','返工管理':'⛭','生产工序汇报':'▧'};
    navEl.replaceChildren();const home=button('','sidenav-item'+(path===HOME?' active':''),()=>openPage(HOME),'主页');home.append(node('span','nav-icon','⌂'),node('span','label','主页'));navEl.append(home);
    const q=norm(menuText);
    for(const [group,items] of groups){
      const matching=items.filter(p=>!q||norm(group+p.title+(p.schema.subgroup||'')).includes(q));if(!matching.length)continue;
      const isOpen=!!q||expanded.has(group);const head=button('','sidenav-item'+(isOpen?' expanded':''),()=>{if(collapsed){collapsed=false;expanded.add(group);}else if(expanded.has(group))expanded.delete(group);else expanded.add(group);root.classList.toggle('folded',collapsed);navigation();},group);
      head.classList.toggle('current',pages.get(path)?.group===group);
      head.setAttribute('aria-expanded',isOpen);head.append(node('span','nav-icon',icons[group]||'▦'),node('span','label',group),node('span','arrow','›'));navEl.append(head);
      if(!isOpen||collapsed)continue;const children=node('div','section-body');let last='';
      for(const p of matching){if(p.schema.subgroup&&p.schema.subgroup!==last)children.append(node('div','subgroup',p.schema.subgroup));last=p.schema.subgroup||'';
        const b=button(p.title,'subpage'+(last?' nested':'')+(p.key===path?' active':''),()=>openPage(p.key));if(p.key===path)b.setAttribute('aria-current','page');children.append(b);
      }navEl.append(children);
    }
  }
  function tabstrip(){
    const strip=node('div','tabstrip');
    for(const k of tabs){if(k===HOME&&tabs.length>1&&path!==HOME)continue;const item=node('div','tab'+(k===path?' active':'')),title=k===HOME?'主页':pages.get(k)?.title;
      item.append(button(title,'tab-name',()=>openPage(k)));if(k!==HOME)item.append(button('×','tab-x',()=>{const n=tabs.indexOf(k);tabs.splice(n,1);if(k===path)openPage(tabs[Math.max(0,n-1)]||HOME);else tabstrip();},'关闭 '+title));
      strip.append(item);
    }tabEl.replaceChildren(button('‹','tab-arrow',()=>strip.scrollBy({left:-240,behavior:'smooth'}),'向左滚动标签'),strip,button('›','tab-arrow',()=>strip.scrollBy({left:240,behavior:'smooth'}),'向右滚动标签'));
  }
  function render(){
    root.classList.toggle('folded',collapsed);navigation();tabstrip();main.replaceChildren();
    chip.classList.toggle('load-snapshot',!snapshotCount);chip.textContent=snapshotCount?'▤':'载入快照';
    const p=pages.get(path);document.title='mes - '+(p?.title||'主页');main.dataset.page=p?.key||'';
    if(!p)return;
    const s=state(p);
    if(p.schema.kind==='trace'&&p.group==='追溯'){
      window.MESTrace.render({main,page:p,state:s});
      return;
    }
    filters(p,s);panels(p,s);grid(p,s);
  }
  function downloadLocal(filename, content, mime) {
    const url = URL.createObjectURL(new Blob([content], {type:mime}));
    const link = document.createElement('a');
    link.href = url; link.download = filename; document.body.append(link); link.click(); link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  function downloadSnapshot() {
    downloadLocal('国内MES-正式页面快照.json', JSON.stringify({schemaVersion:1,pages:records}), 'application/json');
  }
  function downloadManifest() {
    const rows=[['模块','页面','核验日期','数据范围','正式总数（同次查询）','已采主表行','其他表行','备注']];
    for(const g of catalog)for(const entry of g.pages){
      const page=records[entry.path]||{}, ts=arr(page.tables);
      const dates=str(page.capturedAt).slice(0,10);
      rows.push([g.group,entry.title,dates,page.coverageStatus||page.queryDescription||'',page.total??'',ts[0]?.rows?.length||0,ts.slice(1).reduce((n,t)=>n+arr(t.rows).length,0),page.notes||'']);
    }
    const quote=v=>{let x=String(v??'');if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replace(/"/g,'""')+'"';};
    downloadLocal('国内MES-逐页采集清单.csv','\ufeff'+rows.map(r=>r.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8');
  }
  function downloadStandalone() {
    const copy=document.documentElement.cloneNode(true);
    for(const selector of ['#app','#dialog','#notice'])copy.querySelector(selector)?.replaceChildren();
    copy.querySelector('#dialog')?.removeAttribute('open');
    const embedded=copy.querySelector('script[data-mes-embedded]');
    if(embedded)embedded.textContent='window.MES_SNAPSHOT='+JSON.stringify({schemaVersion:1,pages:records}).replace(/</g,'\\u003c')+';';
    for(const extra of copy.querySelectorAll('input[webkitdirectory]'))extra.remove();
    const rootCopy=copy.querySelector('#app'); if(rootCopy)rootCopy.className='';
    downloadLocal('国内MES-正式数据仿真.html','<!doctype html>\n'+copy.outerHTML,'text/html;charset=utf-8');
  }
  function showInfo(){
    const box=node('div'),p=pages.get(path);
    box.append(node('p','','已载入 '+snapshotCount+' 个页面，目录共 '+pages.size+' 页。'));
    if(p?.record){
      const r=p.record;
      box.append(infoPairs([['页面',p.title],['采集时间',r.capturedAt],['查询范围',r.queryDescription],['核对结果',r.coverageStatus]]));
    }
    const list=node('ul','draftlist');
    for(const [g,items] of groups){
      const li=node('li');li.append(node('strong','',g),node('span','grow'),node('span','menu-count','已采 '+items.filter(p=>p.record).length+' / '+items.length+' 页'));list.append(li);
    }
    box.append(list);
    const buttons=[button('载入本地 JSON','btn primary',()=>file.click()),button('选择快照文件夹','btn',()=>folder.click())];
    if(snapshotCount)buttons.push(button('原始数据 JSON','btn',downloadSnapshot),button('逐页采集清单','btn',downloadManifest));
    if(document.querySelector('script[data-mes-embedded]'))buttons.push(button('保存离线 HTML','btn',downloadStandalone));show('快照信息',box,buttons);
  }


  function specs(p){
    const base=p.schema,raw=arr(p.record?.filters),defs=raw.length?raw:arr(base.filters),out=[];
    for(const d of defs){const label=typeof d==='string'?d:str(d?.label);if(!label||sensitive(label))continue;
      if(base.kind==='trace'&&arr(base.filters).length&&!base.filters.some(k=>norm(k)===norm(label)))continue;
      let options=uniq([...names(d.options),...names(base.filterOptions?.[label])]).filter(x=>!['全部','请选择','所有'].includes(x));
      if(!options.length&&str(d.placeholder).includes('请选择')){
        const table=p.record?.tables?.[0],col=arr(table?.columns).indexOf(label);
        if(col>=0)options=uniq(arr(table.rows).map(row=>str(Array.isArray(row)?row[col]:row[label]).replace(/^(\S+)\s+\1$/,'$1')));
      }
      const hint=str(d.placeholder),range=arr(base.rangeFilters).includes(label)||/开始日期|开始时间|起始日期/.test(hint);
      if(out.at(-1)?.label===label&&out.at(-1).range&&/结束|截止/.test(hint))continue;
      out.push({label,options,hint,range,initial:Array.isArray(d.value)?d.value.join('~'):str(d.value)});
    }return out;
  }
  function bindSearch(form,apply){
    form.onsubmit=e=>{e.preventDefault();apply();};
    form.onkeydown=e=>{
      if(e.key==='Enter'&&!e.isComposing&&e.target instanceof HTMLInputElement){
        e.preventDefault();apply();
      }
    };
  }
  function filters(p,s){
    const defs=specs(p);if(!defs.length)return;const form=node('form','panel panel-inner query-panel'),layout=node('div','query-grid'),reads=[];
    for(const [i,d] of defs.entries()){
      const wrap=node('label','query-field');wrap.append(node('span','query-label',d.label));
      const dates=d.range?d.initial.match(/\d{4}-\d{2}-\d{2}/g)||[]:[];
      const before=s.draft===null?{value:d.range?dates[0]:d.initial,end:dates[1]}:s.draft[i]||{};
      if(/快捷过滤/.test(d.label)){
        const pair=node('span','quick-input'),col=dropdown((s.tables[s.table]?.cols||[]).filter(c=>c!=='操作'&&!sensitive(c)),before.field,'全部字段'),v=textInput(before.value,'请输入');
        pair.append(col,v);wrap.append(pair);reads.push(()=>({label:d.label,field:col.value,value:v.value.trim()}));
      }else if(d.range){
        const pair=node('span','range-input'),a=textInput(before.value),b=textInput(before.end);a.type=b.type='date';a.setAttribute('aria-label',d.label+'开始');b.setAttribute('aria-label',d.label+'结束');
        pair.append(a,node('span','','至'),b);wrap.append(pair);reads.push(()=>({label:d.label,range:true,value:a.value,end:b.value}));
      }else{
        const v=d.options.length?dropdown(d.options,before.value,d.hint||'请选择'+d.label):textInput(before.value,d.hint||'请输入'+d.label);
        wrap.append(v);
        if(!d.options.length&&/时间|日期/.test(d.label)){
          wrap.classList.add('date-field');v.inputMode='numeric';
          const picker=node('input','date-picker');picker.type='date';picker.value=before.value||'';picker.setAttribute('aria-label','选择'+d.label);
          picker.onchange=()=>{v.value=picker.value;};wrap.append(picker);
        }
        reads.push(()=>({label:d.label,value:v.value.trim(),exact:!!d.options.length}));
      }layout.append(wrap);
    }
    const actions=node('div','search-actions'),lookupBtn=names(p.record?.buttons).find(n=>/^(搜索|查询|查找)$/.test(n))||'查询';
    actions.append(button(lookupBtn,'btn primary query-search',applyFilters),button('重置','btn query-reset',()=>{s.draft=[];s.criteria=[];s.search='';s.selected=null;s.page=1;render();}));
    if(defs.length>1){
      const fold=button(s.queryCollapsed?'⌄':'⌃','query-fold',()=>{s.queryCollapsed=!s.queryCollapsed;form.classList.toggle('is-collapsed',s.queryCollapsed);fold.textContent=s.queryCollapsed?'⌄':'⌃';fold.setAttribute('aria-label',s.queryCollapsed?'展开':'收缩');},s.queryCollapsed?'展开':'收缩');
      form.classList.toggle('is-collapsed',!!s.queryCollapsed);actions.append(fold);
    }
    form.append(layout,actions);main.append(form);
    bindSearch(form,applyFilters);
    function applyFilters(){
      if(!form.reportValidity())return;
      const values=reads.map(f=>f());if(values.some(v=>v.range&&v.end&&v.value>v.end)){tip('请核对开始和结束日期');return;}
      s.draft=values;s.criteria=values.filter(v=>v.value||v.end);s.page=1;s.search='';s.selected=null;
      if(p.schema.kind==='trace'||p.schema.kind==='form'||p.title.includes('扫码')){related(s.criteria.find(v=>v.value)?.value||'');return;}render();
    }
  }
  function panels(p,s){
    const r=p.record;
    if(p.key==='生产工序汇报/生产汇报台账'&&arr(r?.summaryCards).length){
      const row=node('section','panel ledger-summary');
      for(const info of r.summaryCards){const card=node('div','ledger-stat');card.append(node('span','',info.label),node('strong','',info.value),node('small','',info.description));row.append(card);}
      main.append(row);return;
    }
    if(p.schema.kind==='trace'){const b=node('section','panel panel-inner trace-hint');b.append(node('span','','按单号或条码定位已收录的关联记录。'),button('关联查询','btn tiny',()=>related('')));main.append(b);}
    const actual=arr(r?.panels),texts=names(r?.text),values=new Map();
    for(const f of arr(r?.filters))if(f?.label&&f.value!=null)values.set(norm(f.label),str(f.value));
    for(const line of texts){const m=/^([^:：\n]{1,35})[:：]\s*(.+)$/.exec(line);if(m)values.set(norm(m[1]),m[2]);}
    for(const a of actual)if(arr(a.fields).length){const box=node('section','panel panel-inner');if(a.title)box.append(node('h2','page-divider',str(a.title)));box.append(infoPairs(a.fields));main.append(box);}
    const fields=names(p.schema.fields);
    if(!actual.length&&fields.length){const b=node('section','panel panel-inner'),g=node('div',p.schema.kind==='dashboard'?'status-grid':'qty-grid');for(const k of fields){const metric=node('div','metric');metric.append(node('span','',k),node('strong','',val(k,values.get(norm(k)))||'—'));g.append(metric);}b.append(g,node('div','inline-note','“—” 表示字段为空或当前快照未收录。'));main.append(b);}
    const secs=(rowDetails.recordScoped(p)?[]:arr(p.schema.sections)).filter(a=>!s.tables.some(t=>norm(t.title)===norm(a.title)));
    if(secs.length){const b=node('details','panel panel-inner');b.append(node('summary','','页面分区（'+secs.length+'）'));for(const a of secs){const e=node('details','panel-inner');e.append(node('summary','',a.title));if(arr(a.fields).length)e.append(infoPairs(a.fields.map(k=>[k,values.get(norm(k))])));if(arr(a.buttons).length)e.append(node('p','inline-note','页面按钮　'+a.buttons.join('、')));if(!arr(a.fields).length&&!arr(a.buttons).length)e.append(node('p','inline-note','分区内容尚未收录。'));b.append(e);}main.append(b);}
    if(texts.length){const b=node('details','panel panel-inner');b.open=p.schema.kind==='dashboard'||!s.tables.length;b.append(node('summary','','页面显示内容'));const content=node('div','panel-text');for(const text of texts)if(!sensitive(text))content.append(node('p','',text));b.append(content);main.append(b);}
  }
  function rowCells(t,r){return Array.isArray(r)?r.map(str):t.cols.map(c=>str(r?.[c]));}
  function rows(s){const t=s.tables[s.table];if(!t)return [];const edits=s.edits.get(s.table)||new Map(),out=[];
    t.rows.forEach((r,i)=>{const v=edits.get(i);if(v!==null)out.push({id:i,cells:v||rowCells(t,r),draft:edits.has(i)});});
    for(const r of s.adds.get(s.table)||[]){const v=edits.get(r.id);if(v!==null)out.push({id:r.id,cells:v||r.cells,draft:true});}return out;
  }
  function applicable(label,cols){
    const key=norm(label),exact=cols.findIndex(c=>norm(c)===key);if(exact>=0)return [exact];
    if(/状态$/.test(key)){const a=cols.flatMap((c,i)=>/状态$/.test(c)?[i]:[]);if(a.length===1)return a;}
    const parts=key.split(/[/|、｜]/).filter(Boolean);
    if(/料号|物料编码|产品编码/.test(key))parts.push('料号','物料编码','产品编码');
    if(/批次/.test(key))parts.push('批次');if(/订单/.test(key))parts.push('订单');if(/日期|时间/.test(key))parts.push(key.replace(/日期|时间/g,''));
    return cols.flatMap((c,i)=>c&&c!=='操作'&&!sensitive(c)&&(!/日期|时间/.test(key)||/日期|时间/.test(c))&&parts.some(k=>k&&(norm(c).includes(k)||k.includes(norm(c))&&norm(c).length>1))?[i]:[]);
  }
  function filtered(s,t,all){
    const global=s.search.toLowerCase(),valid=t.cols.flatMap((c,i)=>!sensitive(c)&&c!=='操作'?[i]:[]);
    const defs=s.criteria.map(d=>({...d,index:d.field?applicable(d.field,t.cols):/快捷过滤|关键字|关键词|搜索内容/.test(d.label)?valid:applicable(d.label,t.cols)}));
    return all.filter(r=>(!global||valid.some(i=>str(r.cells[i]).toLowerCase().includes(global)))&&defs.every(d=>d.index.some(i=>{
      const value=str(r.cells[i]).toLowerCase();if(!d.range)return d.exact?value.replace(/^(\S+)\s+\1$/,'$1')===d.value.toLowerCase():value.includes(d.value.toLowerCase());const day=value.replace(/\//g,'-').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(day)&&(!d.value||day>=d.value)&&(!d.end||day<=d.end);
    })));
  }
  function empty(title,detail){const b=node('div','empty');b.append(node('strong','',title));if(detail)b.append(node('span','',detail));return b;}
  const grey=n=>/[（(](?:灰|灰色|禁用|不可用)[)）]$/.test(n);
  const bare=n=>str(n).replace(/\s*[（(](?:灰|灰色|禁用|不可用)[)）]$/,'').trim();
  function official(name,cls,fn){const b=button(bare(name),cls,fn);if(grey(name)){b.disabled=true;b.title='正式页面显示为不可用';}return b;}
  function grid(p,s){
    const box=node('section','panel list-panel');main.append(box);const t=s.tables[s.table],bar=node('div','toolrow'),tools=node('div','tool-list');
    const captured=names(p.record?.buttons),labels=uniq(captured.length?captured:names(p.schema.buttons)).filter(n=>!/^(查询|搜索|重置|查找|收缩|收起|展开)$/.test(n));
    const actionBtn=(n,cls)=>official(n,cls,()=>act(n,p,s));
    for(const n of labels)tools.append(actionBtn(n,'btn'+(/^(添加|新建|新增)$/.test(n)?' primary':'')));
    if(changes.length)tools.append(button('撤销演练（'+changes.length+'）','btn soft',undo));
    if(tools.childElementCount){bar.append(tools);box.append(bar);}
    if(!t){if(!p.record)box.append(empty('本页尚未采集','载入快照后可以查看已收录的内容。'));else if(!arr(p.record.text).length&&!arr(p.record.panels).length)box.append(empty('本页未收录业务记录'));return;}
    if(s.tables.length>1){
      const ledger=p.key==='生产工序汇报/生产汇报台账',strip=node('div',ledger?'ledger-modes':'surface-tabs');
      for(const [i,table] of s.tables.entries()){
        const select=()=>{s.table=i;s.selected=null;s.picks=new Set();s.page=1;s.search='';if(!ledger){s.criteria=[];s.draft=[];}render();};
        if(ledger){
          const label=node('label',i===s.table?'active':''),radio=node('input');
          radio.type='radio';radio.name='ledger-mode';radio.checked=i===s.table;radio.onchange=select;
          label.append(radio,document.createTextNode(table.title));strip.append(label);
        }else strip.append(button(table.title,i===s.table?'active':'',select));
      }
      if(ledger){bar.prepend(strip);if(!bar.isConnected)box.prepend(bar);}else box.append(strip);
    }
    const all=rows(s),hits=filtered(s,t,all),count=Math.max(1,Math.ceil(hits.length/s.limit));s.page=Math.max(1,Math.min(count,s.page));
    const hide=s.hidden.get(s.table)||new Set(),visible=t.cols.flatMap((c,i)=>c&&c!=='操作'&&!hide.has(i)?[i]:[]);
    const op=t.cols.indexOf('操作'),possible=t.actions.length?t.actions:s.table===0?names(p.schema.actions):[];
    const planColumns=p.group==='计划管理'&&t.cols.includes('下推工单')&&t.cols.includes('补投工单');
    const actionColumn=op>=0||(!planColumns&&possible.length>0);
    const wrap=node('div','table-area'),table=node('table','data-table'),head=node('thead'),hr=node('tr'),body=node('tbody');hr.append(node('th','pickcell',''));for(const i of visible)hr.append(node('th','',t.cols[i]));if(actionColumn)hr.append(node('th','actions','操作'));head.append(hr);table.append(head,body);wrap.append(table);box.append(wrap);
    table.style.minWidth=(visible.length*112+(actionColumn?128:0)+48)+'px';
    const showSelection=!t.sourceCols?.length||t.cols.some(c=>c==='操作'||c==='序号')||possible.length>0;
    if(!showSelection)table.classList.add('no-selection');
    if(p.key==='产品管理/产品列表'&&s.table===0) {
      table.classList.add('product-list');
      const weights={'序号':6.6667,'客户':8.3333,'产品编码':11.6667,'产品名称':11.6667,'规格型号':11.6667,'创建时间':11.6667,'状态':11.6667,'备注':11.6667,'操作':11.6667};
      for(const th of hr.children)th.style.width=(weights[th.textContent]||3.3333)+'%';
    }
    const visibleRows=hits.slice((s.page-1)*s.limit,s.page*s.limit);
    const radioList=s.table===0&&batchList(p);
    const picks=s.picks||(s.picks=new Set());
    const pickAll=node('input');pickAll.type='checkbox';pickAll.setAttribute('aria-label','选择本页全部记录');if(!radioList)hr.firstElementChild.append(pickAll);
    const syncSelection=()=>{
      visibleRows.forEach((row,i)=>{const tr=body.rows[i];if(!tr)return;const yes=picks.has(row.id);tr.classList.toggle('selected',yes);tr.querySelector('input').checked=yes;});
      const count=visibleRows.filter(r=>picks.has(r.id)).length;
      pickAll.checked=count>0&&count===visibleRows.length;pickAll.indeterminate=count>0&&count<visibleRows.length;pickAll.disabled=!visibleRows.length;
    };
    const selectedHost=s.table===0&&rowDetails.placement(p)==='inline'?node('section','selected-detail'):null;
    const updateSelected=(row)=>{if(selectedHost)selectedHost.replaceChildren(detailBody(p,s,row,'').box);};
    for(const r of visibleRows){
      const tr=node('tr',s.selected===r.id?'selected':''),pick=node('td','pickcell'),check=node('input');check.type=radioList?'radio':'checkbox';check.checked=s.selected===r.id;check.setAttribute('aria-label','选择记录');pick.append(check);tr.append(pick);
      tr.onclick=e=>{
        if(radioList){picks.clear();picks.add(r.id);}
        else if(e.target===check){if(check.checked)picks.add(r.id);else picks.delete(r.id);}
        else{const already=picks.size===1&&picks.has(r.id);picks.clear();if(!already)picks.add(r.id);}
        const focus=picks.has(r.id)?r:visibleRows.find(row=>picks.has(row.id));
        s.selected=focus?.id??null;syncSelection();updateSelected(focus||null);
      };
      visible.forEach((i,j)=>{
        const c=t.cols[i],v=val(c,r.cells[i]),td=node('td');
        td.title=v;const sw=/状态/.test(c)&&/^(启用|禁用|停用)(?:\s+\1)?$/.exec(v);
        if(sw)td.append(node('span','mes-switch'+(sw[1]==='启用'?'':' off'),sw[1]));else td.textContent=v;
        if(!j&&r.draft)td.append(node('small','draft-flag','演练'));tr.append(td);
      });
      if(planColumns)visible.forEach((index,j)=>{
        const name=t.cols[index];if(!['下推工单','补投工单'].includes(name))return;
        const linked=!t.sourceCols?.includes(name)&&arr(rowDetails.find(p,t,r.cells)?.tables).some(child=>child.title===name);
        if(!linked&&!str(r.cells[index]).includes('查看'))return;
        const cell=tr.children[j+1];cell.replaceChildren(button('查看','rowlink',e=>{e.stopPropagation();detail(p,s,r,name);}));
      });
      if(actionColumn) {
        const cell=node('td','actions');cell.onclick=e=>e.stopPropagation();
        const evidence=!t.sourceCols?.includes('操作')&&!r.draft?rowDetails.find(p,t,r.cells):null;
        const labels=uniq(possible).filter(n=>op<0||r.draft||str(r.cells[op]).includes(bare(n))||evidence&&/查看|详情|进度/.test(n));
        for(const n of labels)cell.append(official(n,'rowlink',()=>act(n,p,s,r)));
        tr.append(cell);
      }
      body.append(tr);
    }
    pickAll.onchange=()=>{for(const row of visibleRows){if(pickAll.checked)picks.add(row.id);else picks.delete(row.id);}
      const first=visibleRows.find(row=>picks.has(row.id));s.selected=first?.id??null;syncSelection();updateSelected(first||null);};
    syncSelection();
    if(!hits.length)wrap.append(empty(all.length?'无匹配记录':!t.captured?'业务记录尚未采集':t.total===0||p.record?.empty?'暂无数据':'未收录此表记录',all.length?'可调整条件或重置筛选。':''));
    const bottom=node('div','pager'),totalText=node('span','range','共 '+hits.length+' 条');
    totalText.title=t.total!=null?'本地 '+t.rows.length+' 条，正式查询 '+t.total+' 条':'本地 '+t.rows.length+' 条';bottom.append(totalText);
    const size=dropdown((radioList?['5','10','20','30','40','50']:['10','20','50','100','200']).map(x=>x+' 条/页'),s.limit+' 条/页');size.setAttribute('aria-label','每页条数');size.onchange=()=>{s.limit=parseInt(size.value,10);s.page=1;render();};
    function pg(label,n,off=false){const b=button(str(label),'page-no'+(label===s.page?' current':''),()=>{s.page=n;render();});b.disabled=off;bottom.append(b);}pg('‹',s.page-1,s.page===1);
    let last=0;for(const n of uniq([1,s.page-1,s.page,s.page+1,count].filter(i=>i>0&&i<=count)).sort((a,b)=>a-b)){if(last&&n-last>1)bottom.append(node('span','','…'));pg(n,n);last=n;}pg('›',s.page+1,s.page===count);
    const jump=textInput('');jump.type='number';jump.min='1';jump.max=String(count);jump.setAttribute('aria-label','跳至页码');
    jump.onkeydown=e=>{if(e.key==='Enter'&&jump.value&&jump.reportValidity()){s.page=Number(jump.value);render();}};
    bottom.append(size,node('span','','前往'),jump);
    if(radioList){box.classList.add('batch-list');bar.append(bottom);if(!bar.isConnected)box.prepend(bar);}else box.append(bottom);
    if(selectedHost){box.append(selectedHost);updateSelected(visibleRows.find(row=>row.id===s.selected)||null);}
    const note=p.record?.notes;if(note&&(Array.isArray(note)?note.length:str(note).trim())){const d=node('details','source-note');d.append(node('summary','','快照说明'),node('p','',Array.isArray(note)?names(note).join('　'):str(note)));box.append(d);}
  }


  function columns(p,s){
    const t=s.tables[s.table];if(!t)return;const hidden=new Set(s.hidden.get(s.table)||[]),indexes=[],g=node('div','column-list');
    t.cols.forEach((c,i)=>{if(!c||c==='操作')return;indexes.push(i);const l=node('label'),x=node('input');x.type='checkbox';x.checked=!hidden.has(i);x.onchange=()=>x.checked?hidden.delete(i):hidden.add(i);l.append(x,document.createTextNode(c));g.append(l);});
    show('列设置 · '+p.title,g,[button('应用','btn primary',()=>{if(indexes.length&&indexes.every(i=>hidden.has(i))){tip('请保留至少一列');return;}s.hidden.set(s.table,hidden);dialog.close();render();})]);
  }
  function keys(t,r){return uniq(t.cols.flatMap((c,i)=>{const v=str(r.cells[i]).trim();return !sensitive(c)&&/批次|单号|订单编号|订单号|条码|序列号|sn码|物料编码|产品编码|料号|箱码|袋码/i.test(c)&&v.length>=3&&!/\s/.test(v)?[v]:[];}));}
  function detailFields(pairs) {
    const group=node('div','detail-fields');
    for(const field of arr(pairs)) {
      const [label,value,unit]=Array.isArray(field)?field:[field?.label,field?.value,field?.unit];
      if(!label)continue;
      const wrap=node('div','detail-field');wrap.dataset.field=str(label);
      wrap.append(node('span','detail-label',str(label)));
      if(/^data:image\/(?:jpeg|png|gif|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(str(value))) {
        const img=node('img','detail-image');img.src=value;img.alt=str(label);wrap.append(img);
      } else {
        const v=node('span','detail-value'),text=val(label,value),sw=label==='状态'&&/^(启用|禁用|停用)(?:\s+\1)?$/.exec(text);
        if(sw)v.append(node('span','mes-switch'+(sw[1]==='启用'?'':' off'),sw[1]));else v.textContent=text;
        wrap.append(v);if(unit)wrap.append(node('span','detail-unit',str(unit)));
      }
      group.append(wrap);
    }
    return group;
  }
  function groupedDetail(d) {
    const fields=arr(d?.fields);
    if(!fields.some(f=>f?.group&&f.label))return null;
    const names=uniq([...arr(d.sections).filter(s=>typeof s==='string'),...fields.map(f=>f?.group)]);
    const box=node('div','grouped-detail'),anchors=node('div','detail-tabs detail-anchors');
    anchors.setAttribute('aria-label','详情分区');box.append(anchors);
    const sections=new Map();
    for(const name of names){
      const block=node('section','detail-section anchored-section');sections.set(name,block);
      const anchor=button(name,'detail-tab',()=>block.scrollIntoView({block:'start'}));anchors.append(anchor);
      block.append(node('h3','',name),detailFields(fields.filter(f=>f.group===name)));box.append(block);
    }
    for(const table of arr(d.tables)){
      const name=table.group||table.section||(table.title==='首次合格率详情'?'工序直通率':'');
      const section=sections.get(name)||box;
      if(table.title)section.append(node('h4','',table.title));section.append(detailTable(table));
    }
    return box;
  }
  function detailTable(t,schema,query=[],emptyMessage='',branchMap=null,parentPath=[]) {
    const tableBox=node('div','detail-table'),columns=arr(t?.columns||schema?.columns).map(str);
    const area=node('div','table-area'),grid=node('table','data-table'),head=node('thead'),header=node('tr'),body=node('tbody');
    columns.forEach(c=>header.append(node('th','',c)));head.append(header);grid.append(head,body);
    if(columns.length)area.append(grid);
    tableBox.append(area);
    const all=arr(t?.rows);
    const branches=branchMap||rowDetails.treeIndex(t);
    const expanded=new Set();
    const subtablePage={key:'',group:'',schema:{sections:arr(t?.sections)},record:t};
    const childTable={cols:columns,rows:all};
    const data=query.length?all.filter(row=>query.every(([field,value])=>{
      const index=columns.indexOf(field);return index>=0&&str(Array.isArray(row)?row[index]:row[field]).toLowerCase().includes(value.toLowerCase());
    })):all;
    const pager=node('div','pager detail-pager');
    if(!data.length) {
      area.append(node('div','detail-note',emptyMessage||(all.length?'无匹配记录':rowDetails.emptyVerified(t)?'暂无数据':t?.total>0?'已知共 '+t.total+' 条，明细行尚未采集':'此记录的明细尚未核实')));
      return tableBox;
    }
    tableBox.append(pager);
    let page=1,size=Number(t.pageSize)>0?Math.min(500,Math.trunc(Number(t.pageSize))):10;
    if(t.paging===false)size=Math.max(1,data.length);
    function draw() {
      const slice=rowDetails.pageSlice(data,page,size);page=slice.current;body.replaceChildren();pager.replaceChildren();
      for(const row of slice.rows) {
        const tr=node('tr'),path=branches.size?[...parentPath,all.indexOf(row)]:[],key=JSON.stringify(path);
        const branch=branches.get(key);
        columns.forEach((c,i)=>{
          const v=val(c,Array.isArray(row)?row[i]:row[c]),td=node('td','',v);td.title=v;
          if(i===0&&branch){
            const toggle=button(expanded.has(key)?'−':'+','tree-toggle',()=>{
              if(expanded.has(key))expanded.delete(key);else expanded.add(key);
              draw();
            });
            toggle.setAttribute('aria-label',expanded.has(key)?'收起下级':'展开下级');
            toggle.setAttribute('aria-expanded',String(expanded.has(key)));td.prepend(toggle);
          }
          if(c==='操作'&&t?.details) {
            const cells=Array.isArray(row)?row:columns.map(k=>row[k]);
            const linked=rowDetails.find(subtablePage,childTable,cells);
            const action=names(t.actions||schema?.actions).find(label=>/查看|详情|明细/.test(label)&&v.includes(label));
            if(linked&&action){
              td.replaceChildren(button(action,'rowlink',()=>{
                const nested=detailBody(subtablePage,{table:0,tables:[childTable]},{cells},action);
                const returnToTable=button('返回','btn',()=>{tableBox.replaceChildren(area,pager);draw();});
                tableBox.replaceChildren(node('h3','',nested.title),nested.box,returnToTable);
              }));
            }
          }
          tr.append(td);
        });
        body.append(tr);
        if(branch&&expanded.has(key)){
          const childRow=node('tr','expanded-detail-row'),cell=node('td','nested-detail');cell.colSpan=Math.max(1,columns.length);
          cell.append(detailTable(branch,null,[],'',branches,path));childRow.append(cell);body.append(childRow);
        }
      }
      if(t.paging===false){pager.hidden=true;return;}
      const label=query.length?'匹配 '+data.length+' 条':t.total==null?'已收录 '+data.length+' 条':'共 '+t.total+' 条'+(t.total!==data.length?'，已收录 '+data.length+' 条':'');
      pager.append(node('span','range',label));
      const sizes=dropdown(uniq([10,20,50,100,size]).sort((a,b)=>a-b).map(n=>n+' 条/页'),size+' 条/页');sizes.setAttribute('aria-label','明细每页条数');
      sizes.onchange=()=>{size=parseInt(sizes.value,10);page=1;draw();};pager.append(sizes);
      const prev=button('‹','page-no',()=>{page--;draw();},'明细上一页'),next=button('›','page-no',()=>{page++;draw();},'明细下一页');
      prev.disabled=page===1;next.disabled=page===slice.pages;pager.append(prev,node('span','page-no current',page+' / '+slice.pages),next);
    }
    draw();return tableBox;
  }
  function detailTools(content,section,showTable) {
    const {table,schema,panel}=section;
    const filters=arr(table?.filters??panel?.filters??schema?.filters).map(f=>typeof f==='string'?f:str(f?.label)).filter(Boolean);
    const buttons=names(table?.buttons??panel?.buttons??schema?.buttons);
    if(!filters.length&&!buttons.length)return;
    const tools=node('form','tool-list detail-tools'),inputs=[];
    const run=()=>showTable(inputs.map(([label,input])=>[label,input.value.trim()]).filter(([,v])=>v));
    bindSearch(tools,run);
    for(const label of filters){
      const wrap=node('label','query-field'),input=textInput('','请输入'+label);wrap.append(node('span','query-label',label),input);tools.append(wrap);inputs.push([label,input]);
    }
    for(const label of buttons){
      const action=()=>{
        if(/^(查询|搜索)$/.test(label)){run();return;}
        if(label==='重置'){for(const [,input] of inputs)input.value='';run();return;}
        if(label==='返回'){if(dialog.open)dialog.close();else render();return;}
        if(label==='前往配置中心'&&pages.has('产品管理/关键物料配置')){if(dialog.open)dialog.close();openPage('产品管理/关键物料配置');return;}
        tip('当前为离线查看');
      };
      tools.append(official(label,'btn',action));
    }
    content.append(tools);
  }
  function shippingView(p, table, row, detail) {
    const box=node('div','record-detail-body shipping-view');
    const sourceFields=new Map(arr(detail?.fields).map(f=>Array.isArray(f)?f:[f.label,f.value]));
    const aliases={'外箱批次':'外箱批次号','销售订单':'销售订单号'};
    const values=arr(p.schema.detailFields).map(label=>{
      const alias=aliases[label]||label;
      const index=table.cols.indexOf(alias);
      const value=sourceFields.has(label)?sourceFields.get(label):sourceFields.has(alias)?sourceFields.get(alias):index>=0?row.cells[index]:'';
      return [label,value];
    });
    box.append(detailFields(values));
    const schema=arr(p.schema.sections)[0];
    const source=arr(detail?.tables).find(t=>arr(t.columns).includes('外箱SN码')&&arr(t.columns).includes('产品SN码'));
    const tools=node('form','detail-tools shipping-query'),inputs=new Map(),results=node('section','detail-results');
    for(const name of ['外箱SN码','产品SN码']){
      const wrap=node('label','query-field'),input=textInput('','请输入'+name);
      wrap.append(node('span','query-label',name),input);tools.append(wrap);inputs.set(name,input);
    }
    let criteria=[];
    function apply(){
      criteria=Array.from(inputs,([name,input])=>[name,input.value.trim()]).filter(([,v])=>v);
      results.replaceChildren(detailTable(source?{...source,pageSize:50}:null,schema,criteria,source?'':'此出货单的产品明细尚未收录。'));
    }
    function exportRows(){
      if(!source){tip('此出货单的产品明细尚未收录');return;}
      const columns=source.columns;
      const rows=source.rows.map(line=>Array.isArray(line)?line:columns.map(c=>line[c])).filter(line=>criteria.every(([name,v])=>str(line[columns.indexOf(name)]).toLowerCase().includes(v.toLowerCase())));
      const quote=value=>{const v=str(value);return '"'+(/^[=+@\t\r-]/.test(v)?"'":'')+v.replace(/"/g,'""')+'"';};
      downloadLocal('出货详情.csv','\uFEFF'+[columns,...rows].map(line=>line.map(quote).join(',')).join('\r\n'),'text/csv;charset=utf-8');
    }
    tools.append(button('查询','btn primary',apply),button('导出','btn',exportRows));bindSearch(tools,apply);
    box.append(tools,results);apply();return {box,placement:'page',title:'基础信息'};
  }
  function detailBody(p,s,r,title) {
    const t=s.tables[s.table],box=node('div','record-detail-body');
    const parent=r && !r.draft && s.table===0?rowDetails.find(p,t,r.cells,r.id):null;
    const named=parent?.actionDetails?.[title]||parent?.views?.[title];
    const d=named || (title==='操作日志'&&parent?{
      title,fields:[],tables:arr(parent.tables).filter(t=>t.title===title),panels:arr(parent.panels).filter(t=>t.title===title)
    }:parent);
    if(p.key==='外箱管理/出货管理'&&title==='查看'&&r)return shippingView(p,t,r,d);
    if(p.key==='生产管理/pqc巡检' && d){
      return {box:window.MESPqc.render(d),placement:'page',title:'巡检内容'};
    }
    if(p.group==='工厂日志管理' && title==='操作日志' && Array.isArray(named?.items)){
      const timeline=node('ol','record-timeline');
      for(const item of named.items){
        const event=node('li'),line=node('div','timeline-heading');
        const values=arr(item.values).filter(Boolean);
        if(values.length)for(const value of values)line.append(node('span','',str(value)));
        else line.textContent=str(item.title);
        event.append(line);if(item.description)event.append(node('p','',item.description));
        timeline.append(event);
      }
      box.append(timeline);
      if(!named.items.length)box.append(node('p','detail-note',named.complete?'暂无数据':'操作记录尚未核实'));
      return {box,placement:rowDetails.placement(p,named),title:named.title||title,closeLabel:'取消'};
    }
    if(p.key==='生产工序汇报/生产订单' && d?.action==='报工进度'){
      box.classList.add('report-progress');
      const summary=node('div','report-progress-summary'),fields=arr(d.fields);
      summary.append(detailFields(fields.slice(0,3)),detailFields(fields.slice(3)));
      box.append(summary);
      for(const table of arr(d.tables))box.append(detailTable({...table,paging:false}));
      if(d.formula)box.append(node('p','detail-source-text',d.formula));
      return {box,placement:rowDetails.placement(p,d),title:d.title};
    }
    const grouped=p.group==='工厂日志管理'?groupedDetail(d):null;
    if(grouped&&title!=='操作日志')return {box:grouped,placement:rowDetails.placement(p,d),title:str(d.title)||title};
    const inline=rowDetails.placement(p,d)==='inline';
    if(!inline && title!=='操作日志') {
      const known=arr(d?.fields).filter(x=>Array.isArray(x)?x[0]:x?.label&&!x.group);
      const shown=new Set(known.map(x=>Array.isArray(x)?x[0]:x.label));
      const fallback=arr(p.schema.detailFields).filter(x=>!shown.has(x)).map(c=>{
        const index=t.cols.indexOf(c);return [c,r&&index>=0?r.cells[index]:''];
      });
      const pairs=[...known,...fallback];
      if(pairs.length)box.append(detailFields(pairs));
      if(!d)box.append(node('p','detail-note','此记录的查看详情尚未采集。'));
    }
    const sections=rowDetails.sections(p,d,title);
    if(sections.length) {
      const tabs=node('div','detail-tabs'),content=node('section','detail-section');tabs.setAttribute('role','tablist');content.setAttribute('role','tabpanel');
      const open=(section,i)=>{
        Array.from(tabs.children).forEach((tab,j)=>{tab.classList.toggle('active',j===i);tab.setAttribute('aria-selected',String(j===i));});
        content.replaceChildren();
        const {panel,table,schema}=section;
        const panelFields=arr(panel?.fields);
        if(panelFields.length)content.append(detailFields(panelFields));
        const panelText=Array.isArray(panel?.text)?names(panel.text).join('\n'):str(panel?.text);
        if(panelText)content.append(node('p','detail-source-text',panelText));
        for(const subtable of arr(panel?.tables)){if(subtable.title)content.append(node('h3','',str(subtable.title)));content.append(detailTable(subtable));}
        const area=node('div','detail-results');
        const showTable=(criteria=[])=>{
          if(table||arr(schema?.columns).length)area.replaceChildren(detailTable(table,schema,criteria,r?'':'请选择一条记录'));
        };
        detailTools(content,section,showTable);
        if(p.key==='产品管理/产品列表'&&section.title==='关键物料配置'&&r){
          const banner=node('aside','material-info'),copy=node('div'),code=r.cells[t.cols.indexOf('产品编码')]||'';
          copy.append(node('strong','','关键物料配置中心统一维护'),node('div','','当前内容按成品料号 '+code+' 实时读取同一份配置，共用物料不会重复生成待绑定。'));
          banner.append(copy);
          const tools=content.querySelector('.detail-tools');
          const link=Array.from(tools?.querySelectorAll('button')||[]).find(b=>b.textContent==='前往配置中心');
          if(link)banner.append(link);if(tools&&!tools.childElementCount)tools.remove();content.prepend(banner);
        }
        if(table||arr(schema?.columns).length){content.append(area);showTable();}
        else if(!panel)content.append(node('p','detail-note',r?'此记录的明细尚未核实':'请选择一条记录'));
      };
      sections.forEach((section,i)=>{const tab=button(section.title,'detail-tab',()=>open(section,i));tab.setAttribute('role','tab');tabs.append(tab);});
      box.append(tabs,content);open(sections[0],0);
    }
    if(arr(d?.text).length)box.append(node('p','',names(d.text).filter(v=>!sensitive(v)).join('\n')));
    if(d?.notes)box.append(node('p','detail-note',Array.isArray(d.notes)?names(d.notes).join(' '):str(d.notes)));
    return {box,placement:rowDetails.placement(p,d),title:str(d?.title)||title};
  }
  function detail(p,s,r,title='查看') {
    const view=detailBody(p,s,r,title);
    if(view.placement==='page'){
      if(dialog.open)dialog.close();
      const section=node('div','record-detail-page'),card=node('section','panel'),foot=node('footer','record-detail-footer');
      card.append(node('h2','record-title',view.title),view.box);foot.append(button('返回','btn',()=>{render();main.scrollTop=0;}));
      section.append(card,foot);main.replaceChildren(section);main.scrollTop=0;return;
    }
    show(view.title,view.box,[],view.closeLabel);dialog.dataset.placement=view.placement;
  }
  function related(initial){
    const b=node('div'),f=node('form','inline-actions'),x=textInput(initial,'输入完整单号、批次或条码'),results=node('div','hitlist'),msg=node('p','tip');b.append(f,msg,results);
    const search=()=>{results.replaceChildren();const q=x.value.trim().toLowerCase();if(!q){msg.textContent='输入完整字段值，查询已收录页面。';return;}let count=0;
      for(const p of pages.values()){if(!p.record)continue;const s=state(p);s.tables.forEach((t,j)=>{t.rows.forEach((row,i)=>{const cells=rowCells(t,row),col=cells.findIndex((v,h)=>t.cols[h]&&t.cols[h]!=='操作'&&!sensitive(t.cols[h])&&v.trim().toLowerCase()===q);if(col<0)return;count++;if(count>100)return;
        const link=button('','hitrow',()=>{s.table=j;s.criteria=[];s.draft=[];s.search=q;s.page=1;s.selected=i;dialog.close();openPage(p.key);detail(p,s,{id:i,cells,draft:false});});link.append(node('strong','',p.group+' / '+p.title),node('span','',t.cols[col]+' · '+cells[col]));results.append(link);
      });});}msg.textContent=count?'共找到 '+count+' 条匹配记录。'+(count>100?'显示前 100 条。':''):'已收录的快照中没有此字段值。';
    };f.append(x,button('查找','btn primary',search));bindSearch(f,search);show('跨页面关联查询',b);search();x.focus();
  }
  function edit(s,r,value,label){if(!s.edits.has(s.table))s.edits.set(s.table,new Map());const map=s.edits.get(s.table),had=map.has(r.id),prev=map.get(r.id);map.set(r.id,value);changes.push({label,undo:()=>had?map.set(r.id,prev):map.delete(r.id)});}
  function undo(){const last=changes.pop();if(last){last.undo();render();tip('已撤销本机演练 · '+last.label);}}
  function formEdit(n,p,s,r){
    const t=s.tables[s.table],b=node('div'),form=node('form','form-grid'),controls=[];b.append(node('p','tip','更改保存在当前离线会话，可撤销。'),form);
    t.cols.forEach((c,i)=>{if(!c||['序号','#','操作'].includes(c)||sensitive(c))return;const l=node('label','edit-field',c),v=textInput(r?.cells[i]);l.append(v);form.append(l);controls.push([i,v]);});
    function save(){const values=r?r.cells.slice():Array(t.cols.length).fill('');for(const [i,v] of controls)values[i]=v.value.trim();if(!r&&!values.some(Boolean)){tip('请填写至少一个字段');return;}if(r&&values.every((v,i)=>v===r.cells[i])){tip('字段尚未更改');return;}
      if(r){edit(s,r,values,n);s.selected=r.id;}else{if(!s.adds.has(s.table))s.adds.set(s.table,[]);const a=s.adds.get(s.table),entry={id:'draft-'+(++s.seq),cells:values};a.push(entry);changes.push({label:n,undo:()=>{const i=a.indexOf(entry);if(i>=0)a.splice(i,1);}});s.search='';s.draft=[];s.criteria=[];s.selected=entry.id;s.page=Math.ceil(rows(s).length/s.limit);}
      dialog.close();render();tip('已保存本机演练');
    }form.onsubmit=e=>{e.preventDefault();save();};show('本机演练 · '+n+' · '+p.title,b,[button('保存演练','btn primary',save)]);
  }
  function exportLocal(p,s,r){
    const t=s.tables[s.table];if(!t){tip('本页未收录表格');return;}const idx=t.cols.flatMap((c,i)=>c&&c!=='操作'&&!sensitive(c)?[i]:[]),list=r?[r]:filtered(s,t,rows(s)),q=v=>{const text=str(v);return '"'+(/^[=+@\t\r-]/.test(text)?"'":'')+text.replace(/"/g,'""')+'"';};
    const data=[idx.map(i=>t.cols[i]),...list.map(r=>idx.map(i=>r.cells[i]))].map(row=>row.map(q).join(',')).join('\r\n'),href=URL.createObjectURL(new Blob(['\uFEFF',data],{type:'text/csv;charset=utf-8'})),a=node('a');a.href=href;a.download=p.title+'-本地快照.csv';a.click();setTimeout(()=>URL.revokeObjectURL(href),1000);tip('已生成本地 CSV，共 '+list.length+' 条');
  }
  function act(n,p,s,r){
    const t=s.tables[s.table];if(/列设置|显示列|自定义列/.test(n)){columns(p,s);return;}
    if(/导出|下载数据/.test(n)){exportLocal(p,s,r);return;}
    if(!r&&t)r=rows(s).find(row=>row.id===s.selected);
    if(/全屏/.test(n)){const promise=document.fullscreenElement?document.exitFullscreen():root.requestFullscreen?.();Promise.resolve(promise).catch(()=>tip('浏览器未进入全屏'));return;}
    if(/查询|追溯|反查/.test(n)){related((r?keys(t,r)[0]:'')||s.draft?.find(v=>v.value)?.value||s.search||'');return;}
    if(t&&/^(新增|新建|添加)(记录|一条|数据)?$/.test(n)){formEdit(n,p,s,null);return;}
    if(t&&/^(编辑|修改|删除|移除)(记录|数据)?$/.test(n)){if(!r){tip('请先选择记录');return;}
      if(/删除|移除/.test(n))show('本机演练 · '+n,node('p','','从本次演练中移除此记录，可使用「撤销演练」恢复。'),[button('移出演练列表','btn danger',()=>{edit(s,r,null,n);s.selected=null;dialog.close();render();})]);else formEdit(n,p,s,r);return;
    }
    if(r&&/查看|详情|明细|进度|操作日志|测试参数/.test(n)){detail(p,s,r,n);return;}
    if(/刷新|重新加载/.test(n)){render();tip('已重新显示本地快照');return;}
    const box=node('div');box.append(node('p','','页面提供「'+n+'」。此操作的运行结果尚未采集。'),infoPairs([['模块',p.group],['页面',p.title],['操作',n]]));show('操作预览 · '+n,box);
  }
  function preferPage(previous, candidate) {
    if(!previous)return candidate;
    const score=p=>[p.scopeYear===2026?1:0, arr(p.tables?.[0]?.rows).length,Number(p.total)||0,arr(p.panels).length];
    const a=score(previous),b=score(candidate);let pick=false;
    for(let i=0;i<a.length;i++){if(a[i]!==b[i]){pick=b[i]>a[i];break;}}
    const chosen=pick?candidate:previous, other=pick?previous:candidate;
    const merged={...other,...chosen};
    if(previous.queries||candidate.queries){
      const queries=new Map(Object.entries(previous.queries||{}));
      for(const [input,value] of Object.entries(candidate.queries||{}))queries.set(input,rowDetails.merge(queries.get(input),value));
      merged.queries=Object.fromEntries(queries);
    }
    if(chosen.tables?.length===1 && other.tables?.length>1)merged.tables=[chosen.tables[0],...other.tables.slice(1)];
    if(previous.detailKeyFields && candidate.detailKeyFields &&
       JSON.stringify(previous.detailKeyFields)!==JSON.stringify(candidate.detailKeyFields))throw Error('两份快照的详情关联字段不一致');
    if(previous.details||candidate.details) {
      const mergedDetails=new Map(Object.entries(previous.details||{}));
      for(const [id,d] of Object.entries(candidate.details||{}))mergedDetails.set(id,rowDetails.merge(mergedDetails.get(id),d));
      merged.details=Object.fromEntries(mergedDetails);
    }
    return merged;
  }
  function applyYearScope(key, record) {
    const isSN=key==='生产管理/SN管理';
    const isTest=key==='生产管理/测试数据'||key==='生产管理/上位机测试数据';
    if((!isSN&&!isTest)||Number(record.scopeYear)===2026||!record.tables?.[0])return record;
    const table=record.tables[0], labels=isSN?['测试时间','使用时间']:['操作时间'];
    const indices=table.columns.flatMap((name,i)=>labels.includes(str(name))?[i]:[]);
    const rows=table.rows.filter(row=>indices.some(i=>/^2026(?:年|[-/.]|$)/.test(str(Array.isArray(row)?row[i]:row[table.columns[i]]))));
    return {...record,total:null,complete:false,fullDatabaseTotal:record.total,
      queryDescription:'仅保留已采行中，'+labels.join('或')+'明确显示为2026年的记录。',
      coverageStatus:'2026年可核实行，年度总数待核',
      notes:isSN?'SN管理没有日期筛选。按生产年份核对须使用生产批次的生产日期。':'已取得的页面行按操作时间筛选，未取得年度总数。',
      tables:[{...table,rows},...record.tables.slice(1)]};
  }
  async function importFiles(files) {
    try{
      const combined={pages:{}};
      for(const sourceFile of files){
        if(!sourceFile.name.toLowerCase().endsWith('.json'))continue;
        const data=JSON.parse((await sourceFile.text()).replace(/^\uFEFF/,''));
        if(!data?.pages)continue;
        validate(data);
        for(const [key,record] of Object.entries(data.pages))
          combined.pages[key]=preferPage(combined.pages[key],applyYearScope(key,record));
      }
      if(!Object.keys(combined.pages).length)throw Error('所选文件中没有 MES 页面快照');
      install(combined);tabs=tabs.filter(t=>t===HOME||pages.has(t));
      if(dialog.open)dialog.close();openPage(pages.has(path)?path:HOME);
      tip('已载入 '+snapshotCount+' 个页面快照');
    }catch(error){tip('无法载入快照 · '+error.message);}
  }
  function selectLocal(input) {
    const files=Array.from(input.files||[]);input.value='';
    if(!files.length)return;
    if(changes.length)show('替换当前快照',node('p','','载入后会清空本次演练的更改。'),[button('载入并清空演练','btn primary',()=>importFiles(files))]);
    else importFiles(files);
  }
  file.multiple=true;file.onchange=()=>selectLocal(file);
  const folder=document.createElement('input');folder.type='file';folder.hidden=true;folder.multiple=true;
  folder.setAttribute('webkitdirectory','');folder.onchange=()=>selectLocal(folder);document.body.append(folder);
  dialog.onclick=e=>{if(e.target===dialog)dialog.close();};
  window.addEventListener('hashchange',()=>{const v=readPath();if(v!==path)openPage(v,false);});
  window.matchMedia('(max-width:720px)').addEventListener('change',e=>{collapsed=e.matches;root.classList.toggle('folded',collapsed);navigation();});
  document.addEventListener('keydown',e=>{if(e.key==='/'&&!dialog.open&&!['INPUT','SELECT','TEXTAREA'].includes(document.activeElement?.tagName)){
    e.preventDefault();const search=textInput('','搜索菜单'),list=node('div','hitlist'),box=node('div');
    const update=()=>{list.replaceChildren();for(const p of pages.values())if((p.group+p.title).includes(search.value.trim()))list.append(button(p.group+' / '+p.title,'hitrow',()=>{dialog.close();openPage(p.key);}));};
    search.oninput=update;box.append(search,list);update();show('搜索菜单',box);search.focus();
  }if(e.key==='Escape'&&!dialog.open&&innerWidth<=720){collapsed=true;root.classList.add('folded');}});
  try{install(window.MES_SNAPSHOT||{pages:{}});}catch(error){install({pages:{}});tip('内嵌快照格式有误 · '+error.message);}
  path=initialPage(readPath(),window.MES_INITIAL_PAGE);tabs=uniq([HOME,path]);if(pages.has(path))expanded.add(pages.get(path).group);shell();

})();
