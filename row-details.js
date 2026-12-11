/* Record-scoped MES views. Field values are kept as strings, including leading zeroes. */
(() => {
  'use strict';
  const list = value => Array.isArray(value) ? value : [];
  const text = value => value == null ? '' : String(value);
  const own = (object, key) => object && Object.hasOwn(object, key);
  const parentCounts = new WeakMap();
  const legacyKeys = {
    '计划管理/生产工序计划': ['生产订单编号'],
    '生产工序汇报/生产订单': ['生产订单编号'],
    '返工管理/返工单': ['返工单号']
  };
  const inlinePages = new Set(['生产管理/生产批次', '生产管理/SN管理', '外箱管理/外箱批次', '外箱管理/外袋批次']);
  const actionPages = new Set([
    '产品管理/产品列表', '产品管理/条码统计表', '测试管理/测试工序', '生产管理/历史测试数据',
    '生产管理/pqc巡检', '工厂日志管理/全部工厂日志', '工厂日志管理/个人工厂日志',
    '外箱管理/出货管理', 'SOP管理/模板管理', '计划管理/生产工序计划', '计划管理/完成工序计划单列表',
    '计划管理/取消工序订单列表', '返工管理/返工单', '生产工序汇报/生产订单'
  ]);
  function placement(page, detail) {
    return detail?.placement || detail?.detailPlacement || (detail?.viewMode==='page'?'page':null) || page.record?.detailPlacement || (inlinePages.has(page.key) ? 'inline'
      : page.key === '产品管理/产品列表' ? 'page' : 'dialog');
  }
  function recordScoped(page) {
    return !!page.record?.detailPlacement || inlinePages.has(page.key) || actionPages.has(page.key)
      || list(page.schema.detailTabs).length > 0;
  }
  function listProjection(table, schema, record) {
    const actual=list(table.columns), expected=list(schema.columns);
    const excerpt=/核对记录/.test(text(record?.coverageStatus)) || /正式界面只读核对记录/.test(text(record?.source));
    if (!excerpt || !expected.length || !expected.some(c=>!actual.includes(c))) return table;
    const columns=[...expected,...actual.filter(c=>!expected.includes(c))];
    const indices=columns.map(c=>actual.indexOf(c));
    const rows=list(table.rows).map(row=>indices.map((index,i)=>index<0?'':Array.isArray(row)?row[index]:row[columns[i]]));
    return {...table, columns, rows};
  }
  function valuesFor(columns, row, fields) {
    if (!fields.length || !Array.isArray(row) && !row) return null;
    const values = [];
    for (const field of fields) {
      const i = columns.indexOf(field);
      if (i < 0 || columns.lastIndexOf(field) !== i) return null;
      const value = text(Array.isArray(row) ? row[i] : row[field]);
      if (value === '') return null;
      values.push(value);
    }
    return values;
  }
  function uniqueParent(table, fields, values) {
    let cached = parentCounts.get(table.rows);
    if (!cached) { cached = new Map(); parentCounts.set(table.rows, cached); }
    const signature = JSON.stringify([table.cols, fields]);
    if (!cached.has(signature)) {
      const counts = new Map();
      for (const row of table.rows) {
        const tuple = valuesFor(table.cols, row, fields);
        if (!tuple) continue;
        const key = JSON.stringify(tuple);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      cached.set(signature, counts);
    }
    return cached.get(signature).get(JSON.stringify(values)) === 1;
  }
  function find(page, table, cells, originalIndex) {
    const source = page.record;
    if (!source || !table || !Array.isArray(table.rows)) return null;
    if (Number.isInteger(originalIndex) && source.complete === true && source.total === table.rows.length) {
      const attached = list(source.snapshotRowDetails).filter(item => item.rowIndex === originalIndex &&
        item.capturedAt === source.capturedAt && item.detail && Array.isArray(item.row) &&
        JSON.stringify(item.row) === JSON.stringify(cells) &&
        JSON.stringify(table.rows[originalIndex]) === JSON.stringify(cells));
      if (attached.length === 1) return attached[0].detail;
    }
    if (!source.details) return null;
    const declared=source.detailKeyFields || source.primaryKey || legacyKeys[page.key];
    const fields = Array.isArray(declared)?declared:typeof declared==='string'?[declared]:[];
    const values = valuesFor(table.cols, cells, fields);
    if (!values) return null;
    const keys = [JSON.stringify(values)];
    if (values.length === 1) keys.push(values[0]);
    for (const key of keys) {
      if (!own(source.details, key)) continue;
      const d = source.details[key];
      if (!d || typeof d !== 'object') continue;
      if (d.keyFields && JSON.stringify(d.keyFields) !== JSON.stringify(fields)) continue;
      if (d.keyValues && JSON.stringify(list(d.keyValues).map(text)) !== JSON.stringify(values)) continue;
      if (uniqueParent(table, fields, values)) return d;
    }
    return null;
  }
  function sections(page, detail, action) {
    const all = list(page.schema.sections);
    const schema = recordScoped(page) ? all : [];
    const parts=list(detail?.sections).filter(s=>s&&typeof s==='object');
    const tables = [...list(detail?.tables),...parts.filter(s=>Array.isArray(s.columns)&&Array.isArray(s.rows))];
    const panels = [...list(detail?.panels),...parts];
    const names = [...new Set([...schema, ...tables, ...panels].map(x => x.title).filter(Boolean))];
    const segment = typeof action === 'string' && names.includes(action) ? action : '';
    const eligible = segment ? [segment] : names.filter(n => !(action === '查看' && n === '操作日志'));
    return eligible.map(title => ({title, schema:schema.find(x => x.title === title),
      table:tables.find(x => x.title === title), panel:panels.find(x => x.title === title)}));
  }
  function emptyVerified(table) {
    return !!table && list(table.rows).length === 0 && !(Number(table.total)>0) && (table.total === 0 || table.complete === true
      || table.status === 'empty_verified' || table.emptyVerified === true);
  }
  function mergeTree(primary, secondary) {
    if(!list(secondary.nestedTables).length)return primary;
    const sameRows=(a,b)=>!!a&&!!b&&JSON.stringify([a.columns,a.rows])===JSON.stringify([b.columns,b.rows]);
    if(!sameRows(primary,secondary))return primary;
    const kept=treeIndex(primary),incoming=treeIndex(secondary);
    const ordered=list(secondary.nestedTables).filter(t=>Array.isArray(t.parentPath)).sort((a,b)=>a.parentPath.length-b.parentPath.length);
    for(const child of ordered) {
      const path=child.parentPath,key=JSON.stringify(path);
      let aligned=true;
      for(let i=1;i<path.length;i++){
        const ancestor=JSON.stringify(path.slice(0,i));
        if(!sameRows(kept.get(ancestor),incoming.get(ancestor))){aligned=false;break;}
      }
      if(aligned&&!kept.get(key)?.columns)kept.set(key,child);
    }
    return {...primary,nestedTables:[...kept.values()].filter(t=>t.columns)};
  }
  function merge(old, fresh) {
    if(!old)return fresh;
    if(!fresh)return old;
    const combined={...old,...fresh};
    if(old.fields||fresh.fields) {
      const fields=new Map();
      for(const field of [...list(old.fields),...list(fresh.fields)]){
        const label=Array.isArray(field)?field[0]:field?.label;
        if(label)fields.set(JSON.stringify([field.group||'',label]),field);
      }
      combined.fields=[...fields.values()];
    }
    for(const kind of ['tables','panels']) {
      if(!old[kind]&&!fresh[kind])continue;
      const parts=new Map();
      for(const item of [...list(old[kind]),...list(fresh[kind])]) {
        if(!item||!item.title)continue;
        const previous=parts.get(item.title);
        if(!previous){parts.set(item.title,item);continue;}
        if(kind==='panels'){parts.set(item.title,merge(previous,item));continue;}
        const complete=t=>emptyVerified(t)||(t.complete===true&&Number.isInteger(t.total)&&t.total===list(t.rows).length);
        const rank=t=>[Number(complete(t)),list(t.rows).length,text(t.capturedAt)];
        const a=rank(previous),b=rank(item);
        const diff=a.findIndex((v,i)=>v!==b[i]);
        parts.set(item.title,diff<0||b[diff]>a[diff]?mergeTree(item,previous):mergeTree(previous,item));
      }
      combined[kind]=[...parts.values()];
    }
    return combined;
  }
  function pageSlice(rows, page, size) {
    const pages = Math.max(1, Math.ceil(rows.length / size));
    const current = Math.max(1, Math.min(page, pages));
    return {current, pages, rows:rows.slice((current - 1) * size, current * size)};
  }
  function treeIndex(table) {
    const branches=new Map();
    const valid=path=>Array.isArray(path)&&path.length>0&&path.every(n=>Number.isInteger(n)&&n>=0);
    for(const path of list(table?.expandablePaths))if(valid(path))branches.set(JSON.stringify(path),{});
    for(const child of list(table?.nestedTables))if(valid(child.parentPath))branches.set(JSON.stringify(child.parentPath),child);
    return branches;
  }
  const api = {placement, recordScoped, find, sections, emptyVerified, pageSlice, merge, listProjection, treeIndex};
  if (typeof window !== 'undefined') window.MESRowDetails = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
