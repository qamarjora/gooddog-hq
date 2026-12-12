/**
 * Тексты и кнопки для сотрудника.
 *
 * Сводка:
 *   📄 {Источник} № {номер}
 *   {название} — {кол-во} {ед. склада}
 *   Итого {сумма} ₸
 *   ⚠️ … (только если проверка не прошла)
 * Заметки модели сотруднику не показываются (они уходят владельцу, см. SupplyFlow.gs).
 */

/** 12345.5 -> «12 345,5» (до 3 знаков, без хвостовых нулей). */
function supplyFmtNum_(n) {
  if (n === null || n === undefined) return '—';
  var s = String(Math.round(n * 1000) / 1000);
  var parts = s.split('.');
  var intPart = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return parts[1] ? intPart + ',' + parts[1] : intPart;
}

/** «1 позиция / 2 позиции / 5 позиций». */
function supplyPlural_(n, one, few, many) {
  var m10 = n % 10;
  var m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Шапка: «📄 Источник № номер» (для чека без номера — ФП); у запасного поставщика — «Поставщик: … (по умолчанию)». */
function supplyDocHeader_(doc) {
  var head = doc.sourceDefault
    ? '📄 Поставщик: ' + supplyEsc_(doc.source) + ' (по умолчанию)'
    : '📄 ' + supplyEsc_(doc.source);
  if (doc.doc_number) head += ' № ' + supplyEsc_(doc.doc_number);
  else if (doc.doc_type === 'receipt' && doc.fp) head += ' ФП ' + supplyEsc_(doc.fp);
  return head;
}

/** « · 5 784 ₸» — сумма строки как в накладной (или пусто, если суммы нет). */
function supplyLineSumText_(l) {
  var sum = l.item && l.item.sum !== null && l.item.sum !== undefined ? l.item.sum
    : (l.item && l.item.qty !== null && l.item.price !== null && l.item.price !== undefined ? l.item.qty * l.item.price : null);
  return sum === null || sum === undefined ? '' : ' · ' + supplyFmtNum_(Math.round(sum * 100) / 100) + ' ₸';
}

/** Сводка по состоянию документа (st.doc + st.match). */
function supplySummaryText_(st) {
  var doc = st.doc;
  var lines = [supplyDocHeader_(doc)];

  st.match.lines.forEach(function (l) {
    if (l.status !== 'ready') return; // «пропускать» и неготовые в сводку не попадают
    lines.push(supplyEsc_(l.name) + ' — ' + supplyFmtNum_(l.qtyWh) + (l.unit ? ' ' + supplyEsc_(l.unit) : '') +
      (l.packQty ? ' (' + supplyFmtNum_(l.item.qty) + ' × ' + supplyFmtNum_(l.packQty) + ')' : '') +
      supplyLineSumText_(l) +
      (l.rule && supplyIsDryRun_() ? ' (по правилу)' : '')); // пометка — только в режиме проверки
  });

  lines.push('Итого ' + supplyFmtNum_(doc.total) + ' ₸');

  var warns = supplyMatchStaffWarnings_(doc, st.match);
  if (warns.length) {
    lines.push('');
    warns.forEach(function (w) { lines.push('⚠️ ' + supplyEsc_(w)); });
    lines.push('Проверьте строки с ⚠️: если ошибка — «Исправить», если всё верно — «Верно».');
  }

  var text = lines.join('\n');
  return text.length > 4000 ? text.substring(0, 3990) + '\n…' : text;
}

/** Сообщение после записи: что именно принято на склад (сотрудник сверяет с накладной). */
function supplyAcceptedText_(st) {
  var lines = ['✅ Принято · ' + supplyFmtNum_(st.doc.total) + ' ₸'];
  st.match.lines.forEach(function (l) {
    if (l.status !== 'ready') return;
    lines.push('• ' + supplyEsc_(l.name) + ' — ' + supplyFmtNum_(l.qtyWh) + (l.unit ? ' ' + supplyEsc_(l.unit) : '') + supplyLineSumText_(l));
  });
  var skipped = st.match.lines.filter(function (l) { return l.status === 'skip'; }).length;
  if (skipped) lines.push('Не оприходовано (не считаем на складе): ' + skipped);
  lines.push('Проверьте: если что-то записано не так — сообщите владельцу.');
  var text = lines.join('\n');
  return text.length > 4000 ? text.substring(0, 3990) + '\n…' : text;
}

/** Нумерованный список позиций документа — подсказка для правки («2 15,5»). */
function supplyPositionsList_(st) {
  return st.match.lines.map(function (l) {
    var row = l.n + '. ' + supplyEsc_(l.docName) + ' — ' + supplyFmtNum_(l.item.qty) +
      (l.item.unit ? ' ' + supplyEsc_(l.item.unit) : '');
    if (l.entry && l.pieces && supplyModeAsks_(l.entry.mode)) {
      row += l.entry.mode === SUPPLY_CONST.MODE_PIECES ? ' (' + l.pieces + ' шт)'
        : ' (ответ: ' + supplyFmtNum_(l.pieces) + (l.entry.mode === SUPPLY_CONST.MODE_JARS && l.jars ? ' × ' + supplyFmtNum_(l.jars) + ' банок' : '') + ')';
    }
    return row;
  }).join('\n');
}

function supplySummaryKeyboard_(sid) {
  return [[
    { text: '✅ Верно', callback_data: 'sup:ok:' + sid },
    { text: '✏️ Исправить', callback_data: 'sup:edit:' + sid },
    { text: '❌ Отмена', callback_data: 'sup:cancel:' + sid }
  ]];
}

function supplyDiscrepancyKeyboard_(sid) {
  return [[
    { text: 'Да', callback_data: 'sup:dn:' + sid },
    { text: 'Есть расхождение', callback_data: 'sup:dy:' + sid }
  ]];
}
