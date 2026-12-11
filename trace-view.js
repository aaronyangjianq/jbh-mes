/* Read-only MES trace pages. Each result belongs to one page and one query. */
(() => {
  'use strict';
  const text = value => value == null ? '' : String(value);
  const label = value => text(value).trim().replace(/[：:]$/, '');
  const element = (tag, className, value) => {
    const result = document.createElement(tag);
    if (className) result.className = className;
    if (value != null) result.textContent = text(value);
    return result;
  };
  function fields(container, names, values) {
    const group = element('dl', 'trace-fields');
    for (const name of names) {
      const field = element('div');
      field.append(element('dt', '', name + '：'), element('dd', '', values.get(name)));
      group.append(field);
    }
    container.append(group);
  }
  function fieldValues(record, section = '基本信息') {
    const values = new Map();
    for (const item of section === '基本信息' ? record?.filters || [] : []) {
      if (/[：:]$/.test(item.label)) values.set(label(item.label), text(item.value));
    }
    for (const panel of record?.panels || []) {
      if (panel.title && panel.title !== section) continue;
      for (const [name, value] of panel.fields || []) values.set(label(name), text(value));
    }
    return values;
  }
  function showRowView(view) {
    const dialog = element('dialog', 'trace-detail-modal');
    dialog.append(element('h2', '', view?.title || '详情'));
    if (view?.columns) {
      const host = element('div');
      grid(host, view.columns, view.rows || [], view.empty ? '暂无数据' : '明细尚未收录', view.rowViews);
      dialog.append(host);
    } else {
      dialog.append(element('pre', '', view?.text || '此行的查看详情尚未收录'));
    }
    const footer = element('footer', 'modal-actions'), close = element('button', 'btn', '关闭');
    close.type = 'button'; close.onclick = () => dialog.close();
    footer.append(close); dialog.append(footer); document.body.append(dialog);
    dialog.onclose = () => dialog.remove(); dialog.showModal();
  }
  function grid(container, columns, entries, message, views) {
    const scroller = element('div', 'trace-scroll');
    const table = element('table', 'data-table trace-table');
    const row = table.createTHead().insertRow();
    for (const title of columns) row.append(element('th', '', title));
    const body = table.createTBody();
    for (const entry of entries) {
      const tr = body.insertRow();
      columns.forEach((col, index) => {
        const value = Array.isArray(entry) ? entry[index] : entry[col];
        const cell = element('td', '', value);
        cell.title = text(value);
        if (['操作','测试数据','参数详情'].includes(col) && /^(查看详情|查询详情)$/.test(text(value))) {
          const button = element('button', 'rowlink', value);
          button.type = 'button'; button.onclick = () => showRowView(views?.[JSON.stringify(entry)]);
          cell.replaceChildren(button);
        }
        tr.append(cell);
      });
    }
    if (!entries.length) {
      const cell = body.insertRow().insertCell();
      cell.colSpan = Math.max(1, columns.length);
      cell.className = 'trace-empty';
      cell.textContent = message;
    }
    scroller.append(table);
    container.append(scroller);
  }
  function matchTable(tables, section, used) {
    const available = tables.filter(t => !used.has(t));
    const match = available.find(t => t.title === section.title) ||
      available.find(t => t.columns?.length && t.columns.join('|') === section.columns.join('|'));
    if (match) used.add(match);
    return match;
  }
  function render({main, page, state}) {
    const schema = page.schema;
    const base = page.record;
    const product = schema.title === '产品码追溯';
    const prompt = schema.filters[0];
    const sectionList = schema.sections || [];
    const pane = element('section', 'panel panel-inner trace-screen');
    const form = element('form', 'trace-query');
    const field = element('label', 'query-field');
    const input = element('input', 'input');
    input.value = state.traceQuery || '';
    input.setAttribute('aria-label', prompt);
    field.append(element('span', 'query-label', prompt), input);
    const search = element('button', 'btn primary query-search', '搜索');
    search.type = 'submit';
    form.append(field, search);
    const body = element('div');
    pane.append(form, body);
    main.append(pane);
    form.onsubmit = event => {
      event.preventDefault();
      state.traceQuery = input.value.trim();
      state.traceSection = null;
      draw();
    };
    function draw() {
      body.replaceChildren();
      const query = state.traceQuery || '';
      const captured = query && Object.hasOwn(base?.queries || {}, query) ? base.queries[query] : undefined;
      const sourceValue = (base?.filters || []).find(f => f.label === prompt)?.value;
      const record = captured || (text(sourceValue).trim() === query ? base : undefined);
      const unavailable = Boolean(query && !record);
      const empty = unavailable ? '此查询尚未收录' : record ? '暂无数据' : '尚未载入此页快照';
      if (unavailable) body.append(element('p', 'inline-note', '当前快照尚未收录该' + prompt + '的正式查询结果。'));
      const values = fieldValues(record);
      fields(body, schema.fields || [], values);
      if (!sectionList.length) return;
      const tabs = element('div', 'trace-tabs');
      const stage = element('div', 'trace-result');
      const active = sectionList.find(s => s.title === state.traceSection) || sectionList[0];
      const used = new Set();
      const matches = new Map(sectionList.map(s => [s.title, matchTable(record?.tables || [], s, used)]));
      if (product) {
        tabs.setAttribute('role', 'tablist');
        for (const section of sectionList) {
          const tab = element('button', section === active ? 'active' : '', section.title);
          tab.type = 'button';
          tab.setAttribute('role', 'tab');
          tab.setAttribute('aria-selected', String(section === active));
          tab.onclick = () => { state.traceSection = section.title; draw(); };
          tabs.append(tab);
        }
        body.append(tabs);
      } else {
        stage.append(element('h3', 'page-divider', active.title));
      }
      body.append(stage);
      if (active.title === '销售订单') { fields(stage, active.columns, fieldValues(record, '销售订单')); return; }
      const table = matches.get(active.title);
      const columns = table?.columns || active.columns || [];
      const data = table?.rows || [];
      const tableHost = element('div');
      if (active.filters?.length) {
        const child = element('form', 'trace-query');
        const sub = element('label', 'query-field');
        const sn = element('input', 'input');
        sub.append(element('span', 'query-label', active.filters[0]), sn);
        const go = element('button', 'btn primary', '查询');
        go.type = 'submit';
        child.append(sub, go);
        if (active.buttons.includes('解绑')) {
          const unbind = element('button', 'btn', '解绑');
          unbind.type = 'button';
          unbind.disabled = true;
          child.append(unbind);
        }
        child.onsubmit = event => {
          event.preventDefault();
          const code = sn.value.trim();
          const idx = columns.indexOf(active.filters[0]);
          const filtered = code ? data.filter(r => text(Array.isArray(r) ? r[idx] : r[active.filters[0]]) === code) : data;
          tableHost.replaceChildren();
          grid(tableHost, columns, filtered, empty, table?.rowViews);
        };
        stage.append(child);
      }
      if (!columns.length) { stage.append(element('p', 'trace-empty', record ? '该分区尚无已收录明细' : empty)); return; }
      grid(tableHost, columns, data, empty, table?.rowViews);
      stage.append(tableHost);
    }
    draw();
  }
  window.MESTrace = { render };
})();
