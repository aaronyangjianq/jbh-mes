/* 国内 MES 菜单与字段。所有列名均为界面标签。业务记录由使用者在本地载入。 */
(() => {
  'use strict';

  const fields = value => value ? value.split('|') : [];
  const section = (title, columns = '', extra = {}) => ({
    title, columns: fields(columns), ...extra
  });
  const page = (title, filters, buttons, columns, actions = '', extra = {}) => ({
    title,
    filters: fields(filters),
    buttons: fields(buttons),
    columns: fields(columns),
    actions: fields(actions),
    kind: 'list',
    ...extra
  });
  const group = (name, pages) => ({
    group: name, pages: pages.map(p => ({...p, path: name + '/' + p.title}))
  });
  const quick = '快捷过滤|快捷过滤|快捷过滤';
  const authorizationUserFields = ['姓名', '公司', '部门', '角色', '状态'];
  const authorizationRoleFields = ['角色代码', '角色名称'];
  const authorizationMenuFields = ['菜单编码', '菜单名称', '系统编码', '创建时间'];
  const permissions = group('权限管理', [
    page('用户管理', quick, '搜索|重置|新增用户', '姓名|公司|部门|角色|状态|操作', '禁用|启用',
      {filterOptions:{'快捷过滤':authorizationUserFields}}),
    page('角色管理', quick, '搜索|重置|新增角色', '角色代码|角色名称|角色说明|创建时间|状态|操作',
      '分配权限|绑定成员|禁用|删除', {filterOptions:{'快捷过滤':authorizationRoleFields}}),
    page('菜单管理', quick, '搜索|重置|新增菜单', '菜单编码|菜单名称|菜单说明|页面地址|排序|创建时间|操作',
      '新增子菜单|编辑|删除', {filterOptions:{'快捷过滤':authorizationMenuFields},
        tabs:['新增','菜单配置'], sections:[section('菜单配置','',{buttons:['保存'],fields:['系统菜单树']})]})
  ]);

  const workshopDashboard = group('生产车间大屏', [
    page('测试工单计划','','','工单号|品号|机种品名|生产数|良品数|计划数|不良数|生产达成率|良品率','',
      {kind:'dashboard', displayTitle:'JINBO 车间生产大屏',
        sections:[section('产线班长','姓名|职务|所属线体|联系方式'),
          section('PQC','姓名|职务|联系方式'), section('设备技术员','姓名|职务|联系方式'),
          section('质量指标','FTT首次通过合格率|PPM制成不良率'), section('时间产出'),
          section('4M信息','录入ECR号|变更内容|变更前|变更后'),
          section('设备运行状态'), section('设备工作状态占比')]})
  ]);
  const testStepOptions = fields('错齿测试|皮带张紧力测试|连杆推力测试|负载噪音测试|气密测试-低压|保压|半成品测试|成品测试|老化测试|老化后成品测试|泄压|外观检查|气阀泄气|流量测试|最大压力测试|气密测试|泵阀一体测试机-1号机|泄气测试');
  const workshopReports = group('车间报表管理', [
    page('测试工序计划台账','日期|工序测试|物料编码|产品名称|工单号|生产批次|销售订单号|计划产量|实际测试数量|状态',
      '搜索|重置|收缩|添加工单计划|导出','序号|工单号|日期|工序测试|物料编码|产品名称|生产批次|销售订单号|计划产量|实际数量|状态|操作','',
      {displayTitle:'工单计划列表',rangeFilters:['日期'],filterOptions:{状态:['未完成','已完成'],工序测试:testStepOptions}}),
    page('人员信息表','组织','','姓名|所属部门|联系方式|照片','',
      {sections:[section('对应线体的大屏人员信息管理','姓名|所属部门|联系方式|照片',{groups:['产线班长','PQC','设备技术员']})]})
  ]);

  const physicalTestFields = '工序|步骤|操作时间|作业时间|测试结果|参数数据|操作';
  const deviceColumns = '设备编码|设备名称|所属组织|管理员|设备说明|购买时间|保养周期|上次保养时间|状态';
  const workStationFields = '工序|岗位计划人数|已上岗人员|已上岗人数|未上岗人数';
  const snProductChildren = '生产批次号|SN码|物料编码|物料名称|数量|单位|规格';
  const binderColumns = verb => '序号|操作人|' + verb + '日期|主SN码|物料编码|物料名称|子SN码|子部件编码|子部件名称|' + verb + '时间';
  const binderFilters = verb => '操作人|' + verb + '日期|主SN码|物料编码|物料名称|子产品SN|子部件编码|子部件名称';
  function packagingLookup(title, snField, detailName) {
    return page(title, snField, '搜索', '', '', {kind:'trace',
      fields:fields('物料编码|物料名称|规格型号|产品数'),
      sections:[section(detailName,'序号|产品SN码|产品料号|产品名称|绑定日期|产品规格',
        {filters:['产品SN码'], buttons:['查询','解绑']})]});
  }
  const traceability = group('追溯', [
    page('产品码追溯','产品SN码','搜索','','',{kind:'trace',fields:fields('生产批次|料号|物料名称|单位|规格|客户|生产时间|销售订单号|备注'),
      sections:[
        section('销售订单','销售订单号|客户名称|下单时间|订单状态|销售组织'),
        section('子部件产品明细',snProductChildren),
        section('子部件信息','层级|生产批次|子部件SN码|子部件物料编码|物料名称|规格|测试结果|测试数据',{actions:['查询详情']}),
        section('子部件批次明细','生产批次|料号|名称|规格|数量|单位|生产日期|销售单号'),
        section('投料明细','收料单号|物料批次|名称|规格|单位|生产日期|投料数量|创建时间'),
        section('测试性能数据',physicalTestFields,{buttons:['下载excel'],actions:['查看详情']}),
        section('历史测试性能数据',physicalTestFields,{buttons:['下载excel'],actions:['查看详情']}),
        section('品质检测数据','生产订单号|检测人|检测日期|检测结果|报告内容|是否公开报告'),
        section('工序(人岗位)',workStationFields),
        section('设备','设备编码|设备名称|所属组织|管理人|设备说明|购买时间|保养周期|上次保养时间|状态'),
        section('维修记录','测试工序|测试结果|创建时间|不良原因分析|维修对策|维修时间|维修结果|备注'),
        section('返工履历')
      ]}),
    page('批次号追溯','物料批次号','搜索','','',{kind:'trace',fields:fields('物料编码|物料名称|规格型号|物料批次号'),
      sections:[section('投料信息','序号|生产批次|拣货单号|生产时间|销售订单')]}),
    packagingLookup('外箱码追溯','外箱SN码','装箱产品信息'),
    packagingLookup('外袋码追溯','外袋SN码','装袋产品信息'),
    page('解绑日志',binderFilters('解绑'),'搜索|重置|收缩|导出',binderColumns('解绑')+'|解绑原因','',{rangeFilters:['解绑日期']}),
    page('绑定日志',binderFilters('绑定'),'搜索|重置|收缩|导出',binderColumns('绑定'),'',{rangeFilters:['绑定日期']})
  ]);

  const baseMaterial = group('基础模块', [
    page('物料基础','名称|料号|规格|状态|公司','搜索|重置|新增|修改|删除|列设置',
      '料号|名称|规格|公司|仓库|计量单位|分类|保质期|单件类型|体积|体积单位|成品/半成品|重量|重量单位|公司型号|生产工序|状态'),
    page('打印模板管理','名称|规格','搜索|重置|新增模板',
      '规格|模板名称|图片|二维码是否带网址|二维码示例|打印模板类型|操作','添加配置|编辑|删除'),
    page('外购物料规则','名称|料号|供应商名称|状态','搜索|重置|新增|审核|反审核|列设置',
      '料号|名称|规格|是否为单一供应商|供应商代码|供应商名称|供应商产品型号|状态|操作','编辑|删除',
      {filterOptions:{状态:['创建','已审核']}})
  ]);
  const configurationTables = [
    section('关键物料配置','层级|物料编码|物料名称|规格型号|是否有子阶|数量|操作',{buttons:['前往配置中心'],actions:['物料基础配置']}),
    section('BOM结构','BOM层级|子项物料编码|物料名称|规格型号|物料属性'),
    section('测试工序','层级|物料编码|物料名称|规格型号|是否有子阶|测试工序|操作',{buttons:['添加测试工序']}),
    section('非必须测试工序','层级|物料编码|物料名称|规格型号|测试工序|操作',{buttons:['添加测试工序']}),
    section('外箱容量配置','序号|产品编码|产品名称|规格型号|单位容量|操作',{buttons:['新增外箱容量'],actions:['编辑','删除']}),
    section('PE袋容量','外袋编码|外袋名称|规格型号|容量|操作',{buttons:['添加外袋']}),
    section('多产品装箱','层级|物料编码|物料名称|容器编码|容器名称|容量|操作',{actions:['编辑','删除']})
  ];
  const products = group('产品管理', [
    page('产品列表','客户|产品名称|产品编码|创建时间|状态','搜索|重置|新增',
      '序号|客户|产品编码|产品名称|规格型号|创建时间|状态|备注|操作','查看|编辑',
      {detailFields:fields('产品编码|产品名称|规格型号|客户|创建人|创建时间|状态|备注|附件|最后更新时间'),
        detailTabs:configurationTables.map(s=>s.title),sections:configurationTables}),
    page('关键物料配置','物料编码或物料名称','查询|清空|全部展开|全部折叠|配置子项',
      '层级|物料编码|物料名称|规格型号|数量|物料属性|是否物料共存|操作','配置子项|删除',{kind:'workbench',fields:fields('当前根物料|状态|引用产品数|当前待配置')}),
    page('条码统计表','料号|名称','搜索|重置|导出','序号|料号|名称|规格|SN规则|打印模板|是否外购物料|操作','查看',
      {sections:[section('变更记录','序号|编辑人|编辑时间|编辑范围|编辑内容|操作',{buttons:['导出','返回']})]}),
    page('物料清单反查','物料编码','搜索','BOM层级|物料编码|物料名称|规格型号','',
      {kind:'trace',fields:fields('物料编码|物料名称|规格'),sections:[section('父级物料','BOM层级|物料编码|物料名称|规格型号')]})
  ]);
  const testManagement = group('测试管理', [
    page('测试工序','测试工序名称|测试工序类型','搜索|重置|新增',
      '序号|测试工序编码|测试工序名称|测试工序类型|状态|备注|操作','编辑|测试参数',
      {filterOptions:{测试工序类型:fields('采集设备|导入数据|手工输入|上位机')},sections:[section('测试参数','',{buttons:['添加参数','取消','保存参数']})]})
  ]);
  const batchSnColumns = 'sn码|测试状态|测试时间|使用状态|使用时间|料号|物料名称|规格|单位|创建人';
  const childSnColumns = '批次号|SN码|物料编码|物料名称|数量|单位|规格|测试状态|测试时间|使用状态|使用时间|操作';
  const testFilters = '工序|步骤|操作人|SN码|结果|操作时间';
  const testColumns = '产品SN码|工序|步骤|参数|结果|工位名称|设备id|作业时间|操作时间|操作人';
  const testQuery = section('测试数据追溯','产品SN码|工序|参数|结果|操作时间|操作人|状态',
    {filters:['SN码'],buttons:['查询','重置']});
  const reportColumns = '生产订单号|检测人|检测日期|检测结果|报告内容|是否公开报告|操作';
  const testFilterExtras = {rangeFilters:['操作时间'],filterOptions:{结果:['OK','NG']}};
  const production = group('生产管理', [
    page('生产批次','生产批次号|物料名称|生产时间|料号|生产订单编号',
      '搜索|重置|收缩|批量生成SN码|新建生产批次|编辑生产批次|汇报|发起送检',
      '生产批次号|生产订单编号|销售订单编号|生产工序|备注|线体|物料名称|料号|产品规格|单位|生产时间|总数量|完成数量|已测试|通过数量|报废数量|创建人|操作','删除|导出|打印',
      {rangeFilters:['生产时间'],sections:[section('SN码详情',batchSnColumns),
        section('投料明细','序号|物料编码|物料名称|规格型号|待投料数量|已投料数量|状态|操作',{buttons:['扫码投料','审核','反审核']}),
        section('子部件批次','批次号|料号|物料名称|规格|数量|生产日期|操作',{buttons:['子部件绑定']})]}),
    page('SN管理','生产批次号|产品名称|SN码|数字码',
      '搜索|重置|收缩|SN拍照绑定|SN手动绑定|SN批量拍照绑定|区分左右产品周转码打印|SN绑定打印|ECU手动绑定|按摩部件外观检测打印|ECU盒总成外观检测打印|产品装箱|批量装箱|产品装袋|外袋装箱|多产品装箱|子产品装袋|返工绑定|返工软件升级|EHV产品装箱|下载excel',
      '生产批次号|SN码|物料编码|物料名称|成品码|数字码|数量|单位|规格|测试状态|测试时间|使用状态|使用时间','',
      {sections:[section('子SN码明细',childSnColumns),section('同级SN码明细',childSnColumns),section('生产参数',physicalTestFields)]}),
    page('外观外箱一体打印','','清空|打印外观标|尾数装箱打印|容量装箱打印','','',{kind:'form',
      fields:fields('ECU的SN码|批次|可用数量|成品SN码|外箱批次|未使用外箱数量|外箱SN码|装箱产品数|产品SN码'),
      sections:[section('外观标','',{fields:fields('ECU的SN码|批次|可用数量|成品SN码'),buttons:['清空','打印外观标']}),
        section('外箱','',{fields:fields('外箱批次|未使用外箱数量|外箱SN码|装箱产品数|产品SN码'),buttons:['清空','尾数装箱打印','容量装箱打印']})]}),
    page('MES 智能扫码绑定','主SN码|子SN码','查询|绑定','序号|名称|编码|要求数量|当前数量|未绑定','',
      {kind:'workbench',fields:fields('生产批次号|生产工艺|物料名称|物料规格|操作员'),
        sections:[section('当前绑定概览','',{fields:fields('主SN|总需绑定子码数|已绑定|未绑定|绑定进度')}),
          section('子组件绑定清单','序号|名称|编码|要求数量|当前数量|未绑定')]}),
    page('T12外观绑定','','清空|确认打印','名称|物料编码|要求数量|当前数量','',
      {kind:'form',fields:fields('T12产品批次|剩余可用数量|产品SN码|子部件SN码')}),
    page('测试数据',testFilters,'搜索|重置|收缩|手工输入|导入数据|导出数据|数据查询|产品检测',testColumns,'',
      {...testFilterExtras,sections:[testQuery]}),
    page('历史测试数据','工序|SN码|结果|操作时间|设备id','搜索|重置|收缩|导出',testColumns+'|操作','查看详情',
      {...testFilterExtras,sections:[section('参数详情')]}),
    page('无扫描测试数据','工序|SN码|结果|操作时间|设备id','搜索|重置|收缩|导出',testColumns+'|操作','',testFilterExtras),
    page('上位机测试数据',testFilters,'搜索|重置|收缩|手工输入|导入数据|导出数据|数据查询',
      '产品SN码|工序|步骤|参数|结果|作业时间|操作时间|操作人','',{...testFilterExtras,sections:[testQuery]}),
    page('首件信息填写','编码|产品名称|订单号|生产日期|PO#|客户名称|状态|文件状态','搜索|重置|收缩|新增首件信息|列设置',
      '编码|产品名称|公司型号|客户名称|产品型号|PO#|订单号|数量|销售地|生产时间|生产工序|生产批号|生产班组|首件表头填写操作人|状态|文件状态|操作',
      '检测|查看|删除',{filterOptions:{状态:['暂存','提交'],文件状态:['驳回']}}),
    page('员工挑选登记','SN码|操作人|操作时间','搜索|重置|导出','SN码|标记内容|操作时间|操作人'),
    page('生产送检列表','产品名称|客户|送检人|送检类别|生产批号|检验结果|送检日期|状态','搜索|重置|收缩|提交|列设置',
      '送检人|送检单位|送检日期|送检类别|产品名称|生产批号|客户|产品型号|订单数量|送检数/箱数|状态|抽样数|检验结果|备注|操作',
      '打印送检单|删除',{filterOptions:{送检类别:fields('成品|半成品|配件|其他'),检验结果:['ok','ng'],状态:fields('暂存|提交|已检测')}}),
    page('生产返工重检列表','返工重检单号|产品名称|订单号|生产批号|检验箱号|状态','搜索|重置|收缩|打印返工重检单|列设置',
      '返工重检单号|部门|课线|产品名称|订单号|客户型号|公司型号|生产批号|送检数量|不良数量|检验箱号|缺陷描述|状态|操作','返工重检',
      {filterOptions:{状态:fields('待返工|已返工|已重检')}}),
    page('条码管理','','打印一维码','','',{kind:'form',fields:['打印数量']}),
    page('品质报告上传','','上传文件',reportColumns,'编辑|删除|下载文件'),
    page('品质报告查询','生产订单号|检测人|检验时间','搜索',reportColumns,'编辑|删除|下载文件'),
    page('生产批次大屏','换页时间(秒)','全屏','生产日期|今日生产任务|产品名称|产品料号|计划生产数量|已完成|OK数量|NG数量|良品率|次品率|PQC巡检','',{kind:'dashboard'}),
    page('机台实时数据','机台','链接','','',{kind:'workbench'}),
    page('pqc巡检','批次号|料号|物料名称|审核状态','搜索|重置|收缩|新增',
      '生产批次|料号|物料名称|规格型号|客户|销售订单号|检验员|检验时间|审核状态|审核人|审核时间|操作','查看内容|审核|删除|导出',
      {filterOptions:{审核状态:fields('ok|ng|暂存|未审核')},detailFields:fields('生产批次|产品名称|型号规格|生产时间|销售订单|检验员/时间|是否审批|审核人/时间'),
        sections:[section('巡检项目','项目|描述|工具|频率|结果')]}),
    page('生产看板批次配置','展示日期|线体','打开生产进度大屏|查询|重置|保存上屏配置',
      '是否上屏|展示顺序|线体|成品料号 / 名称|生产批次|计划数量|当前完成|达成率|批次状态|顺序调整','上移|下移',
      {fields:fields('配置归属|当天批次|已选上屏|计划数量|最后保存')}),
    page('MES生产进度大屏','日期|线体','批次上屏配置|全屏展示|前往配置','','',
      {kind:'dashboard',displayTitle:'MES生产进度看板',fields:fields('计划总数|已完成|达成率|展示批次|生产中批次|已完成批次|数据更新时间'),
        sections:[section('生产任务'),section('工站数据')]})
  ]);
  const repairFilters = '产品SN码|物料名称|物料编码|生产批次|状态|创建时间|返工时间';
  const repair = group('维修管理', [
    page('返工列表',repairFilters,'搜索|重置|收缩|新增不良产品|列设置',
      '产品SN码|物料名称|物料编码|生产批次|状态|创建时间|返工时间|操作','返工',
      {filterOptions:{状态:fields('待返工|返工待确认|返工已确认')}}),
    page('产线QC返工确认',repairFilters,'搜索|重置|收缩|导出|列设置',
      '产品SN码|物料名称|物料编码|生产批次|测试工序|测试结果|状态|创建时间|不良原因分析|返工对策|返工结果|返工时间|操作','确认',
      {filterOptions:{状态:fields('返工待确认|返工已确认')}}),
    page('返工通知管理','通知方式|通知环节|通知人员|通知条件','搜索|重置',
      '通知方式|通知环节|通知人员|通知条件|通知内容|操作','编辑',{filterOptions:{通知环节:fields('维修提交通知|维修确认通知')}})
  ]);
  const processManagement = group('工序管理', [
    page('人员管理','工号|姓名|手机|职位','搜索|重置|添加人员|从系统添加',
      '序号|工号|姓名|电话|所属组织|职位|岗位|照片|工班长|课长|主管|入职时间|操作','设置岗位|编辑|删除'),
    page('设备管理','编码|名称','搜索|添加设备',deviceColumns+'|操作','编辑|删除'),
    page('工序设置','工序编号|工序名称','搜索|添加工序','序号|工序编号|工序名称|工序描述|参照效率|工位个数|操作','编辑|删除'),
    page('上岗管理','','上岗',workStationFields,'',{sections:[section('上岗人员','工序|姓名|工号|部门|操作')]})
  ]);
  const printingDevices = group('基础设备', [
    page('打印队列','','','批次号|物料名称|入队时间|规格|供应商|数量|单位|创建人|操作','删除|打印')
  ]);
  const labelTemplates = group('标签模板管理', [
    page('小标打印(print)','料号(Part number)','搜索','序号(Number)|料号(Part number)|名称(name)|规格(specification)|操作(operate)','小标打印(print)')
  ]);
  const logStatuses = {状态:fields('暂存|待确认|驳回|已审核|作废')};
  const logDetail = [
    section('基本信息','',{fields:fields('班长|部门|申请日期|单据编号')}),
    section('总勤务时间','人数|时长(小时)|换算时长(分钟)',{fields:fields('在岗人数(A+)|请假人员(B-)|加班人数(C+)|支援入人数(D+)|支援出人数(E-)|总勤务时间')}),
    section('非作业时间','',{fields:fields('5S(G)|教育训练(H)|重工(J)|换线(K)|设备保养(M)|试产(N)|设备异常(O)|MES异常(O1)|材料异常(P)|待料(P1)|其他(Q)|计划内停机时间|计划外停机时间|非生产时间|备注')}),
    section('工序直通率','总生产数|总不良数|首次合格率'),
    section('KPI','',{fields:fields('实际作业时间(分)|标准作业时间(分)|首次良品率FTT(%)|TEEP(%)|稼动率|生产效率(%)|OEE(%)')}),
    section('操作日志')
  ];
  const monthDays = Array.from({length:31},(_,i)=>String(i+1)).join('|');
  const monthlyIndicators = fields('总生产数(PCS)|总不良数(PCS)|总良品数(PCS)|首次良品率FTT|日历时间(H)|日历时间(分)|TEEP(%)|计划内停机时间(分)|5S(分)|教育训练(分)|重工(分)|换线(分)|设备保养(分)|试产(分)|计划外停机时间(分)|设备异常(分)|MES异常(分)|材料异常(分)|待料P1(分)|其他|在籍人数(个)|在籍人员时间(分)|请假人员时间(分)|加班时间(分)|支援入时间(分)|支援出时间(分)|总勤务时间(分)|非作业时间(小计)|实际作业时间(分)|标准作业时间(分)|稼动率(%)|生产效率(%)|FTT(%)|OEE(%)');
  const factoryLogs = group('工厂日志管理', [
    page('人员维护','工号|姓名|线别|部门','搜索|重置|同步钉钉员工|导出','序号|线别|工号|姓名|入职时间|职位|部门','',{subgroup:'基础维护'}),
    page('产品类别维护','物料编码|物料名称|产线大类别','搜索|重置|新增|导出','序号|物料编码|物料名称|产品大类别|操作','编辑|删除',{subgroup:'基础维护'}),
    page('异常维护','线别|工站|不良项目','搜索|重置|新增|导出','序号|不良编码|线别|检查工站|不良项目|操作','编辑|删除',{subgroup:'基础维护'}),
    page('产能维护','物料编码|物料名称|产线大类别','搜索|重置|导出','序号|物料编码|物料名称|产品大类别|标准工时(单人单件工时)L/T(分)|计划人数|UPH|工作中心|操作','编辑|删除',{subgroup:'基础维护'}),
    page('全部工厂日志','单据编号|班长|申请日期|状态','搜索|重置|确认|列设置',
      '序号|班长|总勤务时间|非作业时间|实际作业时间(分)|标准作业时间(分)|首次良品率FTT|TEEP|稼动率|生产效率|OEE|工作中心|申请日期|单据编号|部门|状态|操作',
      '编辑|查看|操作日志',{tabs:fields('全部|课长待确认'),filterOptions:logStatuses,rangeFilters:['申请日期'],sections:logDetail}),
    page('个人工厂日志','单据编号|申请日期|状态','搜索|重置|新增','序号|单据编号|班长|部门|申请日期|状态|操作','编辑|查看|作废|提交|操作日志',
      {filterOptions:logStatuses,rangeFilters:['申请日期'],sections:logDetail}),
    page('生产绩效月报','线别|时间','搜索|全部导出|导出','序号|项目/日期|'+monthDays+'|total','',
      {rowLabels:monthlyIndicators}),
    page('品质月报','线别|月份','搜索|全部线体导出|导出',
      '序号|生产日期|线别|订单号|产品料号|产品名称|产品类别|标准作业时间|实际作业时间|批量(PSC)|生产数|实际产量|所有工站不良总数(PCS)|首次合格率o(%)','',
      {displayTitle:'生产机种品质月报',
        dynamicColumnGroups:{外观检查:['标签错误'],组装:['零件漏装','螺丝漏锁'],螺丝锁付:['滑牙','未锁到位'],CCD检查:fields('卡扣未到位|卡扣断裂|未锁到位|划伤|螺丝漏锁|漏装|漏装销钉')}})
  ]);
  const packing = group('外箱管理', [
    page('外箱列表','外箱名称|外箱编码|创建时间','搜索|重置|新增','序号|外箱编码|外箱名称|规格型号|创建时间|备注|操作','编辑'),
    page('外箱批次','外箱批次号|外箱名称|生产时间|外箱料号','搜索|重置|新建外箱批次',
      '外箱批次号|销售单号|外箱名称|外箱料号|外箱规格|单位|生产时间|箱数|出货料号|出货产品|出货数量|备注|操作','删除|导出|编辑|打印',
      {sections:[section('SN码明细',batchSnColumns)]}),
    page('出货管理','外箱批次号|外箱编码|装箱日期|外箱名称|装箱产品|装箱日期范围','搜索|重置|收缩|导出',
      '序号|外箱批次号|销售订单号|外箱编码|外箱名称|规格型号|装箱产品|装箱日期|装箱数量|箱数|备注|操作','查看',
      {displayTitle:'出货列表',rangeFilters:['装箱日期范围'],detailFields:fields('外箱批次|外箱编码|外箱名称|规格型号|箱数|装箱日期|装箱产品|装箱数量|销售订单|备注'),
        sections:[section('出货详情','序号|外箱SN码|产品SN码|产品名称',{filters:['外箱SN码','产品SN码'],buttons:['查询','导出','返回']})]}),
    page('管理员配置','','新增','序号|配置项|密码|操作','编辑',{displayTitle:'密码配置'}),
    page('外袋批次','外袋批次号|外袋名称|生产时间|外袋料号','搜索|重置|新建PE袋批次',
      '外袋批次号|销售单号|PE袋名称|PE袋料号|PE袋规格|单位|生产时间|袋数|出货料号|出货产品|出货数量|备注|操作','删除|导出|打印',
      {subgroup:'外袋管理',sections:[section('SN码明细',batchSnColumns)]}),
    page('外袋列表','PE袋名称|PE袋编码|创建时间','搜索|重置|新增','序号|PE袋编码|PE袋名称|规格型号|创建时间|备注|操作','编辑|删除',
      {subgroup:'外袋管理',displayTitle:'PE袋列表'}),
    page('装袋产品','PE袋批次号|PE袋编码|装袋日期|PE袋名称|装袋产品','搜索|重置|收缩|导出',
      '序号|PE袋批次号|销售订单号|PE袋编码|PE袋名称|规格型号|装袋产品|装袋日期|装袋数量|袋数|备注|操作','',{subgroup:'外袋管理',displayTitle:'装袋列表'})
  ]);
  const sop = group('SOP管理', [
    page('分类管理','产品分类名称','搜索|新增','排序|产品分类名称|分类编码|分类所属物料列表|操作','编辑',{subgroup:'基础管理'}),
    page('模板管理','分类','新增','序号|模板名称|模板编码|版本|创建人|创建时间|状态|操作','编辑|查看|删除',
      {detailFields:fields('模板名称|模板编码|版本|创建人|创建时间'),sections:[section('模板预览','',{buttons:['全屏','返回']})]}),
    page('sop列表','产品名称|产品编码|公司型号','搜索|重置|新建','序号|产品名称|产品编码|公司型号|产品正面图示|产品反面图示|操作','编辑|删除')
  ]);

  const workOrderDetailCols = '生产批次号|销售单号|物料名称|料号|产品规格|单位|生产时间|下推数量';
  const planSections = [section('下推工单',workOrderDetailCols,{buttons:['返回']}),
    section('补投工单',workOrderDetailCols+'|备注',{buttons:['返回']})];
  const historicPlanColumns = '序号|线体|生产订单编号|客户零件号|产品编码|产品名称|订单数|已完成数量|未完成数量|交期|开工日期|完成情况|产品类型|产品类别|行号|成品名称|操作人|操作时间|ETD|备注|下推工单|补投工单';
  const historicPlanFilters = '线体|生产订单编号|产品编码';
  const historicalPlanButtons = '搜索|重置|导出|列设置';
  const plans = group('计划管理', [
    page('生产工序计划',historicPlanFilters+'|系统状态|云星空状态',
      '搜索|重置|收缩|下推生产工单|标签补投|完工|取消工单|导出|列设置',
      '序号|线体|生产订单编号|销售订单编号|客户零件号|产品编码|产品名称|数量|已完成数量|未完成数量|工单下推数量|标签补投数量|行号|交期|开工日期|完成情况|产品类型|产品类别|成品名称|云星空状态|系统状态|下推工单|补投工单',
      '查看',{filterOptions:{系统状态:fields('正常|新增|补录|变更'),云星空状态:fields('计划|计划确认|下达|开工|完工|结案|结算')},sections:planSections}),
    page('完成工序计划单列表',historicPlanFilters,historicalPlanButtons,historicPlanColumns,'查看',{displayTitle:'完成工序订单列表',sections:planSections}),
    page('取消工序订单列表',historicPlanFilters,historicalPlanButtons,historicPlanColumns.replace('|备注|','|取消原因|'),'查看',
      {displayTitle:'取消工序订单汇总列表',sections:planSections}),
    page('操作记录','用户|创建日期','搜索|重置','序号|用户|创建日期|创建时间|操作行为|操作内容'),
    page('异常工序订单列表',historicPlanFilters,historicalPlanButtons,historicPlanColumns)
  ]);
  const reworkSections = [
    section('SN明细','SN|来源批次|返工单|返工处理|当前状态'),
    section('返工方案','对象|物料编码|测试工序|本次处理|要求'),
    section('返工前数据','对象SN|原测试记录ID|测试工序|原结果|测试工位|发生时间|数据阶段'),
    section('返工后数据','对象SN|测试记录ID|测试工序|结果|测试工位|发生时间|本周期有效'),
    section('操作记录','时间|SN|操作|内容|操作人'), section('结果信息')
  ];
  const reworkRulesColumns = '序号|物料编码|物料名称|不良代码|不良类别|参考最大次数|返工修复方式|建议检验项目|状态|修改人|修改时间|操作';
  const nonReworkRulesColumns = '序号|物料编码|物料名称|不良代码|不良类别|禁返说明|状态|修改人|修改时间|操作';
  const ruleExportButtons = 'Excel模板|CSV模板|导入Excel/CSV|导出CSV';
  const rework = group('返工管理', [
    page('返工单','返工单号|产品名称|产品编码|订单号|返工方式|返工状态|创建时间','搜索|重置|收缩|返工批次下推|新增返工单',
      '序号|返工单号|产品|产品编码|订单号|返工数量|返工方式|返工方案|完成进度|状态|创建时间|操作','查看|编辑|取消返工',
      {rangeFilters:['创建时间'],filterOptions:{返工方式:fields('全部|OTA|拆PCBA'),返工状态:fields('全部|暂存|待提交|返工中|待结单|已结单|已取消')},
        detailFields:fields('返工单号|产品|订单号|返工数量|返工方式|返工方案|负责人|返工时间|创建时间|状态|备注|返工原因|未维护物料数|已处理|复测完成|合格|报废|完成进度'),
        detailTabs:reworkSections.map(s=>s.title),sections:reworkSections}),
    page('返工方案配置','产品编码|产品名称|状态','搜索|重置','序号|产品编码|产品名称|规格型号|客户|已配置方案|配置状态|操作','配置返工方案',
      {filterOptions:{状态:fields('全部|待配置|已配置')}}),
    page('返工执行','旧成品SN','','','',{kind:'workbench',displayTitle:'子部件流转 / 成品换码与标签打印',fields:['当前工位','旧成品SN'],
      tabs:fields('测试数据处理|成品换码'),sections:[section('测试数据处理','',{fields:fields('定位返工任务|补齐本批测试|转入成品换码')}),
        section('成品换码','',{fields:fields('定位任务|选择本单批次|核对打印标签')})]}),
    page('返工清单维护','物料编码|物料名称|不良代码|状态','搜索|重置|新增可返工规则|'+ruleExportButtons,reworkRulesColumns,'',
      {filterOptions:{状态:fields('全部|启用|停用')},tabs:['可返工清单','不可返工清单'],sections:[
        section('可返工清单',reworkRulesColumns,{buttons:fields('新增可返工规则|'+ruleExportButtons)}),
        section('不可返工清单',nonReworkRulesColumns,{buttons:fields('新增不可返工规则|'+ruleExportButtons)})]})
  ]);
  const laborLedgerColumns = '汇报日期|汇报单号|姓名|工号|部门|订单编号|产品名称|工段|工序编号|工序名称|汇报数量|标准工时(h)|实际工时(h)|异常工时(h)|效率|审核人|入账时间';
  const labor = group('生产工序汇报', [
    page('报工产品','物料编码/名称|启停状态','搜索|重置|新增报工产品|导出|列设置',
      '物料编码|产品名称|规格型号|工序数量|维护状态|启停状态|备注|创建人|创建时间|更新人|更新时间|操作','工序维护|编辑|停用|删除',
      {filterOptions:{启停状态:fields('全部|启用|停用')}}),
    page('生产订单','订单/物料|订单状态|导入日期','搜索|重置|导入 Excel|下载模板|导出|列设置',
      '序号|生产订单编号|物料编码|产品名称|订单数量|工序数量|状态|导入批次|导入人|导入时间|完成时间|触发单号|操作','报工进度',
      {rangeFilters:['导入日期'],filterOptions:{订单状态:fields('全部|待完成|已完成')},
        sections:[section('订单工序报工进度','工序编号|工序名称|工段|数量倍率|标准工时（秒）|最大应报|已入账|主管待审|文员待审|剩余可报|正式完成进度',
          {fields:['完成时间','触发单号']})]}),
    page('报工审核管理','主单/员工/订单/工序|汇报日期|状态','搜索|重置|导出|列设置',
      '日期|汇报单号|员工|订单|工段|工序编号|工序名称|数量|标准工时|实际工时|异常工时|效率|状态|操作','审核',
      {fields:fields('文员待审核|今日已入账|当前文员'),filterOptions:{状态:fields('文员待审核|文员已驳回|已入账')}}),
    page('生产汇报台账','姓名/工号/订单|部门|汇报日期','搜索|重置|导出 Excel|列设置',laborLedgerColumns,'',
      {rangeFilters:['汇报日期'],fields:fields('已入账汇报单|已入账明细|累计标准工时|累计实际工时|综合效率'),tabs:['报工明细','人员效率汇总'],
        sections:[section('报工明细',laborLedgerColumns),
          section('人员效率汇总','排名|统计周期|姓名|工号|部门|已入账主单|明细数量|标准工时合计(h)|实际工时合计(h)|异常工时合计(h)|效率',
            {filters:fields('姓名/工号/订单|部门|统计周期|统计月份'),filterOptions:{统计周期:fields('日|月|季度|年')}})]})
  ]);
  window.MES_CATALOG = [
    permissions, workshopDashboard, workshopReports, traceability, baseMaterial, products, testManagement,
    production, repair, processManagement, printingDevices, labelTemplates, factoryLogs, packing, sop, plans,
    rework, labor
  ];
})();
