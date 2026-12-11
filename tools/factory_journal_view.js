kind => {
  const visible = element => element && element.offsetHeight > 0 &&
    element.getBoundingClientRect().width > 0 && getComputedStyle(element).visibility !== 'hidden';
  const text = element => (element?.innerText || '').trim();
  const displayed = (root, selector) => [...root.querySelectorAll(selector)].filter(visible);
  const main = document.querySelector('main');
  if (!main || document.title !== 'mes - 全部工厂日志') return null;

  if (kind === 'list') {
    if (displayed(main, '.arco-spin-loading').length) return null;
    const tables = displayed(main, 'table.arco-table-element');
    const header = tables.find(table => table.querySelector('th'));
    const body = tables.find(table => table.querySelector('tbody'));
    const pager = displayed(main, '.arco-pagination-total')[0];
    if (!header || !body || !pager) return null;
    const columns = [...header.querySelectorAll('th')].map(text);
    const keyColumn = columns.indexOf('单据编号');
    if (keyColumn < 0) return null;
    const rows = displayed(body, 'tbody tr');
    const values = rows.length === 1
      ? Object.fromEntries(columns.map((column, i) => [column, text(rows[0].cells[i])]))
      : {};
    return {total: text(pager), keys: rows.map(row => text(row.cells[keyColumn])), values};
  }

  if (kind === 'history') {
    const modal = displayed(document, '.arco-modal').find(element =>
      text(element.querySelector('.arco-modal-title')) === '操作日志');
    const body = modal?.querySelector('.arco-modal-body');
    if (!body || displayed(modal, '.arco-spin-loading').length) return null;
    const items = displayed(body, '.arco-steps-item').map(item => ({
      title: text(item.querySelector('.arco-steps-item-title')),
      description: text(item.querySelector('.arco-steps-item-description')),
      values: displayed(item, 'span').filter(node => !node.children.length && text(node)).map(text)
    }));
    if (!items.length && !/暂无数据|暂无记录/.test(text(body))) return null;
    return {title: '操作日志', action: '操作日志', detailPlacement: 'modal', items, text: text(body), complete: true};
  }

  if (kind !== 'detail') return null;
  const card = displayed(main, '.arco-card').find(element =>
    text(element.querySelector('.arco-card-header-title')) === '日志详情' && element.querySelector('.top-title'));
  if (!card || displayed(card, '.arco-spin-loading').length) return null;
  let group = '基本信息';
  const fields = [];
  for (const element of card.querySelectorAll('.item-title,.arco-form-item')) {
    if (element.classList.contains('item-title')) {
      group = text(element);
      continue;
    }
    const label = text(element.querySelector('label'));
    const content = element.querySelector('.arco-form-item-content');
    if (!label || !content) continue;
    const values = displayed(content, 'input,textarea').map(input => input.value.trim()).filter(Boolean);
    const value = values.length ? values.join('、') : text(content);
    fields.push({group, label, value, unit: values.length && text(content) !== value ? text(content) : ''});
  }

  const groupNodes = new Set(displayed(card, 'input').filter(input => !input.closest('.arco-form-item'))
    .map(input => input.parentElement?.parentElement?.parentElement?.parentElement).filter(Boolean));
  const tables = [];
  for (const parent of groupNodes) {
    const lines = [...parent.children].filter(row => row.querySelector('input'));
    if (!lines.length) continue;
    const columns = [...lines[0].children].map(cell => text(cell).replace(/[:：]$/, ''));
    const rows = lines.map(row => [...row.children].map(cell =>
      [...cell.querySelectorAll('input')].map(input => input.value).join('、')));
    if (rows.some(row => row.length !== columns.length)) return null;
    const title = '首次合格率详情' + (tables.length ? ' ' + (tables.length + 1) : '');
    tables.push({title, columns, rows, total: rows.length, complete: true});
  }
  return {
    action: '查看', title: '日志详情', detailPlacement: 'page',
    sections: [...card.querySelector('.top-title').children].map(text),
    fields, tables, visibleText: text(card), captureStatus: 'observed'
  };
}
