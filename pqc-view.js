(() => {
  'use strict';
  function element(tag, cls, value) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (value != null) el.textContent = value;
    return el;
  }
  function render(detail) {
    const host = element('div', 'pqc-view');
    const fields = element('dl', 'trace-fields');
    for (const [name, value] of detail.panels?.find(p => p.title === '基本信息')?.fields || []) {
      const pair = element('div');
      pair.append(element('dt', '', name + '：'), element('dd', '', value));
      fields.append(pair);
    }
    host.append(fields);
    const tables = detail.tables || [];
    if (!tables.length) return host;
    const tabs = element('div', 'detail-tabs'), body = element('div', 'pqc-reports');
    tabs.setAttribute('role', 'tablist');
    function select(active) {
      for (const [index, button] of [...tabs.children].entries()) {
        button.classList.toggle('active', index === active);
        button.setAttribute('aria-selected', String(index === active));
      }
      body.replaceChildren();
      const menu = element('div', 'pqc-stations'), reports = element('div', 'pqc-items');
      body.append(menu, reports);
      const table = tables[active];
      const groups = new Map();
      for (const row of table.rows) {
        const info = Object.fromEntries(table.columns.map((name, index) => [name, row[index]]));
        if (!groups.has(info['工序'])) groups.set(info['工序'], []);
        groups.get(info['工序']).push(info);
      }
      for (const [heading, entries] of groups) {
        const section = element('details', 'pqc-process');
        section.open = true;
        section.append(element('summary', '', heading));
        const anchor = element('button', 'btn tiny', heading);
        anchor.type = 'button';
        anchor.onclick = () => {section.open = true; section.scrollIntoView({block:'start'});};
        menu.append(anchor);
        for (const info of entries) {
          const item = element('article', 'pqc-item');
          for (const name of ['项目', '描述', '工具', '频率', '结果']) {
            const line = element('div');
            line.append(element('span', '', name + '：'), element('span', '', info[name]));
            item.append(line);
          }
          section.append(item);
        }
        reports.append(section);
      }
    }
    for (const [i, table] of tables.entries()) {
      const tab = element('button', '', table.title);
      tab.type = 'button';
      tab.setAttribute('role','tab');
      tab.onclick = () => select(i);
      tabs.append(tab);
    }
    host.append(tabs,body);
    select(0);
    return host;
  }
  window.MESPqc = {render};
})();
