'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const details = require('../row-details.js');

const columns = ['工单', '行号', '产品'];
const rows = [['TEST', '01', 'X'], ['TEST', '02', 'X'], ['TEST', '03', 'Y']];
const rowTable = {cols:columns, rows};
const sheet = (code, count) => ({title:'部件', columns:['编码'],
  rows:Array.from({length:count}, (_, i) => [code + '-' + i]), total:count});
const a = {keyFields:['工单','行号'], keyValues:['TEST','01'], tables:[sheet('A', 11)]};
const b = {keyFields:['工单','行号'], keyValues:['TEST','02'], tables:[sheet('B', 1)]};
const page = {key:'工单/明细', schema:{sections:[{title:'部件',columns:['编码']}]},
  record:{detailPlacement:'inline', detailKeyFields:['工单', '行号'], details:{
    '["TEST","01"]':a, '["TEST","02"]':b
  }}};

test('two rows sharing the order and product keep separate components across child pages', () => {
  const first = details.sections(page, details.find(page, rowTable, rows[0]))[0].table;
  const second = details.sections(page, details.find(page, rowTable, rows[1]))[0].table;
  assert.deepEqual(details.pageSlice(first.rows,2,10).rows,[['A-10']]);
  assert.deepEqual(details.pageSlice(second.rows,2,10).rows,[['B-0']]);
  assert.equal(details.find(page,rowTable,rows[2]),null);
  assert.equal(details.sections(page,null)[0].table,undefined);
});

test('incomplete or ambiguous keys cannot display unrelated child records', () => {
  const conflict = {cols:columns, rows:[...rows, ['TEST','01','Z']]};
  assert.equal(details.find(page,conflict,rows[0]),null);
  assert.equal(details.find(page,rowTable,['TEST','1','X']),null);
  assert.equal(details.find(page,rowTable,['TEST','','X']),null);
  const invalid = {...page, record:{...page.record,details:{'["TEST","01"]':b}}};
  assert.equal(details.find(invalid,rowTable,rows[0]),null);
});

test('legacy order details bind to the documented order field only', () => {
  const legacy = {key:'计划管理/生产工序计划',schema:{},record:{details:{'0001':a.tables[0]}}};
  const table = {cols:['生产订单编号','产品'],rows:[['0001','X'],['0002','0001']]};
  assert.equal(details.find(legacy,table,table.rows[0]),a.tables[0]);
  assert.equal(details.find(legacy,table,table.rows[1]),null);
  assert.equal(details.find({...legacy,key:'其他/页面'},table,table.rows[0]),null);
});

test('only verified empty children appear as zero', () => {
  assert.equal(details.emptyVerified({rows:[],total:0}),true);
  assert.equal(details.emptyVerified({rows:[],status:'empty_verified'}),true);
  assert.equal(details.emptyVerified({rows:[],complete:false}),false);
  assert.equal(details.emptyVerified(null),false);
  assert.equal(details.emptyVerified({rows:[],total:3,complete:true}),false);
});

test('importing another snapshot of one parent retains independent child tabs and verified rows', () => {
  const first={fields:[['名称','测试甲']],tables:[sheet('A',11)]};
  const next={fields:[['单位','EA']],tables:[{title:'部件',columns:['编码'],rows:[]},{title:'工序',columns:['步骤'],rows:[['检查']]}]};
  const merged=details.merge(first,next);
  assert.equal(merged.tables[0].rows.length,11);
  assert.equal(merged.tables[1].title,'工序');
  assert.equal(merged.fields.length,2);
});

test('reconstruct official excerpt columns without moving observed fields or filling missing values', () => {
  const source={columns:['订单','数量'],rows:[['TEST',0]]},schema={columns:['序号','订单','数量','操作']};
  const result=details.listProjection(source,schema,{coverageStatus:'已核对记录'});
  assert.deepEqual(result.rows,[['','TEST',0,'']]);
  assert.deepEqual(source.rows,[['TEST',0]]);
  assert.equal(details.listProjection(source,schema,{coverageStatus:'正式页面'}),source);
});

test('BOM expansions retain each level’s column titles and follow exact parent row paths', () => {
  const first={parentPath:[0],columns:['子项物料'],rows:[['X']]};
  const second={parentPath:[1],columns:['料号'],rows:[['Y']]};
  const deep={parentPath:[1,0],columns:['层级','需求量'],rows:[['三',4]]};
  const tree=details.treeIndex({nestedTables:[first,second,deep],expandablePaths:[[1,1],[2]]});
  assert.deepEqual(tree.get('[0]'),first);
  assert.equal(tree.get('[0,0]'),undefined);
  assert.deepEqual(tree.get('[1,0]').columns,['层级','需求量']);
  assert.deepEqual(tree.get('[1,1]'),{});
});

test('merge expansion paths only when both captures agree on the order of the parent rows', () => {
  const base={title:'BOM结构',columns:['料号'],rows:[['A'],['B']]};
  const one={parentPath:[0],columns:['子件'],rows:[['X']]},two={parentPath:[1],columns:['子件'],rows:[['Y']]};
  const a={tables:[{...base,nestedTables:[one]}]}, b={tables:[{...base,nestedTables:[two]}]};
  assert.equal(details.merge(a,b).tables[0].nestedTables.length,2);
  const reordered={tables:[{...b.tables[0],rows:[['B'],['A']]}]};
  assert.deepEqual(details.merge(a,reordered).tables[0].nestedTables,[two]);
});
