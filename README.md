# 劲博汇国内 MES 离线仿真

[打开国内 MES 在线原型](https://aaronyangjianq.github.io/jbh-mes/)。首次查看已采数据时，点击右上角「载入快照」，选择 `国内MES-已采原始数据.json`。

离线使用时，下载代码并解压，用浏览器打开 `index.html`。也可点击「选择快照文件夹」，一次读取已整理的页面 JSON。带数据的单文件 HTML 可直接打开。

菜单按正式系统的 18 个模块、81 个功能页面排列。筛选、查看已收录明细、翻页及本机演练都在浏览器中运行。页面的“快照说明”列出数据来源和查询边界。在右上角打开“本地快照”，可下载当前快照的原始 JSON 和逐页 CSV 清单。

## 打包页面快照

准备 Python 3.10 或更新版本以及 Node.js。在项目目录运行：

```sh
python tools/package_snapshot.py --input path/to/captures --output path/to/private-output
```

输入文件为 UTF-8 JSON。每份的 `pages` 对象以“模块/菜单”为键，主表和子表位于 `tables` 数组。保存日期、查询范围、正式结果数和实际覆盖情况。分段列表带 `pageNumber`、`pageSize`、`queryKey` 时可在相同查询下按页合并。生成的 HTML、JSON、CSV 和 ZIP 放在代码仓库之外。

公开仓库存放界面与字段目录。正式订单、SN、测试结果及其他业务行由持有人在本机载入。

## 从已打开的页面采集

[Python 只读分页采集说明](tools/README-capture.md)介绍如何从已筛好的单张 Arco 主表逐页保存 JSON 并续采。此脚本不适用于虚拟滚动表。正式库中的大表按查询范围核对条数，采集清单记录取得的主表行数。
