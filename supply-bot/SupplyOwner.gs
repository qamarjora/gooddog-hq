/**
 * Вопросы владельцу (SUPPLY_OWNER_CHAT_ID): новый поставщик и новая позиция.
 * Документ ждёт ответа; пока владелец не ответил, ничего не оприходуется.
 * Состояние и шаги — см. SupplyFlow.gs. Кнопки: sup:<действие>:<sid>[:<аргумент>].
 *   поставщик: sp (выбор), spp (страница), sps (поиск), spn (не из списка)
 *   позиция:   dc (★ позиция справочника), ic (ингредиент), ics (другое/поиск), isk (не оприходовать), md (режим: d/c/p)
 *   ocancel — отменить документ; sumok — «записать как есть» при расхождении суммы позиций и итога
 */

var SUPPLY_OWNER_TEXT_STEPS = ['owner_supplier_search', 'owner_item_search', 'owner_item_coef'];
var SUPPLY_SUPPLIERS_PER_PAGE = 8;

function supplyBtn_(s) {
  s = String(s);
  return s.length > 48 ? s.substring(0, 47) + '…' : s;
}

/** Снять отметку «выбрать позицию заново» после ответа. */
function supplyClearReassign_(st) {
  (st.doc.items || []).forEach(function (it) { delete it.reassign; });
}

/** Новую позицию выбирает сотрудник (st.itemAsk = 'staff') или владелец. Чат, куда идут вопросы по позиции. */
function supplyItemChat_(st) {
  return st.itemAsk === 'staff' ? st.chatId : supplyOwnerChat_();
}

/** Имя сотрудника из листа «Сотрудники» (или ''). */
function supplyStaffNameOf_(chatId) {
  try {
    var r = supplyStaffReadRows_().filter(function (x) { return String(x.chatId) === String(chatId); })[0];
    return r && r.name ? r.name : '';
  } catch (e) { return ''; }
}

/** Отправка вопроса (владельцу или — для новой позиции — сотруднику); предыдущий вопрос (его кнопки) гасится. */
function supplyOwnerSend_(st, text, keyboard) {
  var chat = /^owner_item/.test(st.step) ? supplyItemChat_(st) : supplyOwnerChat_();
  if (st.ownerMsgId) supplyTgDropKeyboard_(st.ownerMsgChat || supplyOwnerChat_(), st.ownerMsgId);
  var sent = supplyTgSend_(chat, text, keyboard ? { keyboard: keyboard } : {});
  st.ownerMsgId = sent.message_id;
  st.ownerMsgChat = chat;
  supplyStateSet_(st.chatId, st);
  return sent;
}

/** Сотрудник сам выбрал позицию — владельцу короткое сообщение без кнопок (ошибки отправки не ломают сценарий). */
function supplyItemNotifyOwner_(st, docName, how) {
  if (st.itemAsk !== 'staff') return;
  var who = supplyStaffNameOf_(st.chatId) || ('чат ' + st.chatId);
  try {
    supplyTgSend_(supplyOwnerChat_(), supplyDocHeader_(st.doc) + '\n👤 ' + supplyEsc_(who) + ': «' + supplyEsc_(docName) + '» → ' + supplyEsc_(how));
  } catch (e) {
    console.error('supplyItemNotifyOwner_: ' + supplySanitizeSecrets_(e.message));
  }
}

// ---------------------------------------------------------------------------
// Новый поставщик
// ---------------------------------------------------------------------------

/** Текст и кнопки выбора поставщика. list — готовый список (результат поиска) или null (все из Poster). */
function supplyOwnerSupplierView_(st, page, list, isSearch) {
  list = list || supplyPosterSuppliers_(false);
  var per = SUPPLY_SUPPLIERS_PER_PAGE;
  var paged = !isSearch && list.length > per;
  var pages = paged ? Math.ceil(list.length / per) : 1;
  page = Math.max(0, Math.min(page || 0, pages - 1));
  var slice = paged ? list.slice(page * per, (page + 1) * per) : list.slice(0, per);

  var kb = slice.map(function (s) {
    return [{ text: supplyBtn_(s.name), callback_data: 'sup:sp:' + st.sid + ':' + s.id }];
  });
  if (paged) {
    var nav = [];
    if (page > 0) nav.push({ text: '◀', callback_data: 'sup:spp:' + st.sid + ':' + (page - 1) });
    nav.push({ text: (page + 1) + '/' + pages, callback_data: 'sup:spp:' + st.sid + ':' + page });
    if (page < pages - 1) nav.push({ text: '▶', callback_data: 'sup:spp:' + st.sid + ':' + (page + 1) });
    kb.push(nav);
  }
  if (paged || isSearch) kb.push([{ text: '🔍 Поиск', callback_data: 'sup:sps:' + st.sid }]);
  kb.push([{ text: 'Не из списка', callback_data: 'sup:spn:' + st.sid }]);
  kb.push([{ text: '❌ Отменить документ', callback_data: 'sup:ocancel:' + st.sid }]);

  var text = supplyDocHeader_(st.doc) + '\nНовый поставщик: «' + supplyEsc_(st.doc.source) + '». ' +
    (slice.length ? 'Выберите поставщика в Poster' + (paged ? ' (стр. ' + (page + 1) + '/' + pages + ')' : '') + ':'
                  : 'Список пуст.');
  return { text: text, keyboard: kb };
}

function supplyOwnerAskSupplier_(st, page) {
  st.step = 'owner_supplier';
  var v = supplyOwnerSupplierView_(st, page, null, false);
  supplyOwnerSend_(st, v.text, v.keyboard);
}

// ---------------------------------------------------------------------------
// Новая позиция
// ---------------------------------------------------------------------------

/** Диагностика сопоставления для вопроса о новой позиции (поставщик, артикул, кандидат). Сбой диагностики вопрос не ломает. */
function supplyOwnerDiagText_(st, line) {
  try {
    return supplyDirDiagnoseText_(supplyDirDiagnose_(st.doc.source, line.docName, line.sku), st.doc.source, line.sku);
  } catch (e) {
    console.error('supplyOwnerDiagText_: ' + supplySanitizeSecrets_(e.message));
    return '';
  }
}

function supplyOwnerAskItem_(st, n, searchText) {
  var line = st.match.lines[n - 1];
  var cands = supplyPosterSuggest_(searchText || line.docName, searchText ? 8 : 5,
    { onlyKind: line.onlyIngredients ? 'ингредиент' : undefined, refreshIfEmpty: !!searchText }); // слово-исключение (швепс…) — только ингредиенты

  st.step = 'owner_item';
  st.pendingN = n;
  st.pendingIng = null;

  // Сомнительные совпадения со справочником (нечёткое сопоставление) — первыми кнопками.
  var dirCands = searchText ? [] : (line.cands || []);
  var kb = [];
  var dirIds = {};
  dirCands.forEach(function (c, i) {
    dirIds[(c.ptype === 'товар' ? 'p' : 'i') + c.id] = true;
    kb.push([{ text: supplyBtn_('★ ' + (c.posterName || c.name) + ' ' + supplyKindMark_(c.ptype) + ' (' + c.name + ')'),
              callback_data: 'sup:dc:' + st.sid + ':' + i }]);
  });
  cands = cands.filter(function (c) { return !dirIds[c.uid]; });
  cands.forEach(function (c) {
    kb.push([{ text: supplyBtn_(c.name + ' (' + c.unit + ') ' + supplyKindMark_(c.kind)), callback_data: 'sup:ic:' + st.sid + ':' + c.uid }]);
  });
  var staff = st.itemAsk === 'staff';
  if (staff) {
    // Сотруднику: похожие позиции, поиск и «не знаю» (решит владелец). «Не оприходовать» и отмена — только у владельца.
    kb.push([{ text: '🔍 Другое', callback_data: 'sup:ics:' + st.sid }]);
    kb.push([{ text: '❓ Не знаю — спросить владельца', callback_data: 'sup:iown:' + st.sid }]);
  } else {
    kb.push([
      { text: '🔍 Другое', callback_data: 'sup:ics:' + st.sid },
      { text: '🚫 Не оприходовать', callback_data: 'sup:isk:' + st.sid }
    ]);
    kb.push([{ text: '❌ Отменить документ', callback_data: 'sup:ocancel:' + st.sid }]);
  }

  // Коротко: что за позиция и что сделать. Диагностика сопоставления — только в логах (supplyOwnerDiagText_).
  var re = !!(line.item && line.item.reassign);
  var text = supplyDocHeader_(st.doc) + (re ? '\n✏️ «' : '\n🆕 «') + supplyEsc_(line.docName) + '» — ' +
    supplyFmtNum_(line.item.qty) + (line.item.unit ? ' ' + supplyEsc_(line.item.unit) : '') +
    (searchText ? '\nПоиск: «' + supplyEsc_(searchText) + '»' : '') +
    (line.onlyIngredients ? '\nТолько ингредиенты (слово «' + supplyEsc_(line.exceptionWord) + '»)' : '') +
    (re ? '\nВыберите правильную позицию склада или нажмите «🔍 Другое» и напишите, как она называется.' :
    kb.length > (staff ? 2 : 3) ? '\nНовый товар в накладной. Выберите, как он называется у нас на складе' +
      (dirCands.length ? ' (★ — уже встречался раньше)' : '') + ', или нажмите «🔍 Другое».'
      : (searchText
        ? '\nПо слову «' + supplyEsc_(searchText) + '» в Poster ничего не нашёл. Попробуйте одно слово (например: чеснок) через «🔍 Другое».'
        : '\nНовый товар в накладной. Похожего на складе не нашёл — нажмите «🔍 Другое» и напишите, как он называется у нас (например: помидор).')) +
    (staff && !re ? '\nНе уверены — нажмите «❓ Не знаю».' : '');
  if (!searchText) console.log('Новая позиция, диагностика:\n' + supplyOwnerDiagText_(st, line));
  supplyOwnerSend_(st, text, kb);
}

/**
 * Сохранить выбор по позиции в справочник и продолжить диалог.
 * mode: прямо / коэффициент / ввод штук / пропускать; ing — ингредиент Poster (для «пропускать» не нужен).
 * mid — id сообщения владельца с кнопками (если выбор сделан кнопкой), иначе подтверждение уйдёт новым сообщением.
 */
function supplyOwnerSaveItem_(st, n, ing, mode, coef, mid) {
  var line = st.match.lines[n - 1];
  var fields = { source: st.doc.source, name: line.docName, mode: mode };
  if (line.sku) fields.sku = line.sku; // артикул документа запоминается вместе с позицией
  if (mode !== SUPPLY_CONST.MODE_SKIP) {
    fields.id = ing.id;
    fields.posterName = ing.name;
    fields.unit = ing.kind === 'товар' ? 'шт' : ing.unit;
    fields.ptype = ing.kind || 'ингредиент'; // «товар» — id в колонке C это id товара (createSupply: type товара)
    fields.coef = (mode === SUPPLY_CONST.MODE_DIRECT || mode === SUPPLY_CONST.MODE_COEF) ? coef : null;
  }
  supplyDirUpsert_(fields);

  var how = mode === SUPPLY_CONST.MODE_SKIP ? 'не оприходовать'
    : ing.name + ' ' + supplyKindMark_(ing.kind) + ' (' + ing.unit + '), ' + mode + (mode === SUPPLY_CONST.MODE_COEF ? ' ×' + supplyFmtNum_(coef) : '');
  if (st.itemAsk === 'staff' && mode !== SUPPLY_CONST.MODE_SKIP) how = ing.name; // сотруднику — без технических подробностей
  var text = supplyDocHeader_(st.doc) + '\n✅ «' + supplyEsc_(line.docName) + '» → ' + supplyEsc_(how);
  var chat = supplyItemChat_(st);
  if (mid) supplyTgEdit_(chat, mid, text);
  else supplyTgSend_(chat, text);
  supplyItemNotifyOwner_(st, line.docName, mode === SUPPLY_CONST.MODE_SKIP ? 'не оприходовать' : ing.name);
  st.itemAsk = null;

  st.ownerMsgId = null;
  st.pendingN = null;
  st.pendingIng = null;
  supplyClearReassign_(st);
  st.match = supplyMatchDoc_(st.doc, st.match.lines);
  supplyFlowAdvance_(st);
}

// ---------------------------------------------------------------------------
// Кнопки владельца
// ---------------------------------------------------------------------------

function supplyOwnerOnCallback_(cq, st, action, arg) {
  var owner = supplyOwnerChat_();
  var mid = cq.message.message_id;
  var itemChat = supplyItemChat_(st);
  var byStaff = st.itemAsk === 'staff';

  // Сотрудник не знает, что это за позиция — вопрос уходит владельцу.
  if (action === 'iown') {
    if (st.step !== 'owner_item' || !byStaff) return;
    supplyTgEdit_(st.chatId, mid, supplyDocHeader_(st.doc) + '\n⏳ «' + supplyEsc_(st.match.lines[st.pendingN - 1].docName) +
      '» — передано владельцу');
    st.ownerMsgId = null;
    st.itemAsk = 'owner';
    st.itemOwnerN = st.pendingN;
    supplyOwnerAskItem_(st, st.pendingN, null);
    return;
  }

  if (action === 'ocancel') {
    supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\n❌ Документ отменён');
    st.ownerMsgId = null;
    supplyTgSend_(st.chatId, '❌ Документ отменён владельцем.');
    supplyFlowDiscard_(st);
    return;
  }

  // --- сумма позиций не равна итогу накладной ---
  if (action === 'sumok') {
    if (st.step !== 'sum_owner') return;
    st.sumAccepted = true;
    st.step = 'confirm';
    st.ownerMsgId = null;
    supplyStateSet_(st.chatId, st);
    supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\n✅ Записать как есть — подтверждено');
    supplyFlowOnConfirm_(st); // дальше как по ✅ сотрудника: вопрос «Фактически всё совпало?»
    return;
  }

  // --- поставщик ---
  if (action === 'spp') {
    if (st.step !== 'owner_supplier') return;
    var v = supplyOwnerSupplierView_(st, Number(arg), null, false);
    supplyTgEdit_(owner, mid, v.text, v.keyboard);
    return;
  }
  if (action === 'sps') {
    if (st.step !== 'owner_supplier') return;
    st.step = 'owner_supplier_search';
    supplyStateSet_(st.chatId, st);
    supplyTgSend_(owner, '🔍 Введите часть названия поставщика.');
    return;
  }
  if (action === 'sp') {
    if (st.step !== 'owner_supplier') return;
    var id = Number(arg);
    var sup = supplyPosterSuppliers_(false).filter(function (s) { return s.id === id; })[0];
    if (!sup) {
      supplyTgSend_(owner, 'Поставщик не найден в Poster. Выберите другого.');
      return;
    }
    supplySupplierSave_(st.doc.source, sup.id, sup.name);
    supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\n✅ Поставщик: ' + supplyEsc_(sup.name));
    st.ownerMsgId = null;
    supplyClearReassign_(st);
  st.match = supplyMatchDoc_(st.doc, st.match.lines);
    supplyFlowAdvance_(st);
    return;
  }
  if (action === 'spn') {
    if (st.step !== 'owner_supplier') return;
    supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\nСоздайте поставщика в Poster и повторите.');
    st.ownerMsgId = null;
    supplyTgSend_(st.chatId, '❌ Документ не принят: поставщика нет в Poster. Владелец уведомлён.');
    supplyFlowDiscard_(st);
    return;
  }

  // --- позиция ---
  if (action === 'dc') {
    // Владелец подтвердил: это позиция из справочника (★).
    if (st.step !== 'owner_item') return;
    var cl = st.match.lines[st.pendingN - 1];
    var cand = (cl.cands || [])[Number(arg)];
    if (!cand) return;
    supplyDirAdopt_(cand.row, st.doc.source, cl.docName, cl.sku);
    supplyTgEdit_(itemChat, mid, supplyDocHeader_(st.doc) + '\n✅ «' + supplyEsc_(cl.docName) + '» → ' +
      supplyEsc_(cand.posterName || cand.name) + (byStaff ? '' : ' (по справочнику)'));
    supplyItemNotifyOwner_(st, cl.docName, cand.posterName || cand.name);
    st.itemAsk = null;
    st.ownerMsgId = null;
    st.pendingN = null;
    supplyClearReassign_(st);
  st.match = supplyMatchDoc_(st.doc, st.match.lines);
    supplyFlowAdvance_(st);
    return;
  }
  if (action === 'ics') {
    if (st.step !== 'owner_item') return;
    st.step = 'owner_item_search';
    supplyStateSet_(st.chatId, st);
    supplyTgSend_(itemChat, byStaff ? '🔍 Напишите, как этот товар называется у нас (например: помидор).'
      : '🔍 Введите слово для поиска ингредиента в Poster.');
    return;
  }
  if (action === 'isk') {
    if (st.step !== 'owner_item' || byStaff) return;
    supplyOwnerSaveItem_(st, st.pendingN, null, SUPPLY_CONST.MODE_SKIP, null, mid);
    return;
  }
  if (action === 'ic') {
    if (st.step !== 'owner_item') return;
    var ing = supplyPosterCatalogFind_(String(arg)); // uid: «i12» — ингредиент, «p345» — товар
    if (!ing) {
      supplyTgSend_(itemChat, 'Позиция не найдена в справочнике Poster. Выберите другую.');
      return;
    }
    var line = st.match.lines[st.pendingN - 1];
    // Режим уже выбран владельцем в каталоге Poster — повторно не спрашиваем.
    var cat = supplyCatalogLoad_()[(ing.kind === 'товар' ? 'товар' : 'ингредиент') + '|' + ing.id];
    if (cat && ing.kind !== 'товар' && cat.mode !== SUPPLY_CONST.MODE_COEF) {
      supplyOwnerSaveItem_(st, st.pendingN, ing, cat.mode, cat.mode === SUPPLY_CONST.MODE_DIRECT ? 1 : null, mid);
      return;
    }
    if (cat && ing.kind !== 'товар' && cat.mode === SUPPLY_CONST.MODE_COEF && cat.coef) {
      supplyOwnerSaveItem_(st, st.pendingN, ing, cat.mode, cat.coef, mid);
      return;
    }
    if (ing.kind === 'товар' || supplyUnitNorm_(line.item.unit) === supplyUnitNorm_(ing.unit)) {
      // Товар — всегда «прямо», коэффициент 1, шт; у ингредиента при совпадении единиц — тоже без лишних вопросов.
      // Единицы совпадают — режим «прямо» без лишних вопросов.
      supplyOwnerSaveItem_(st, st.pendingN, ing, SUPPLY_CONST.MODE_DIRECT, 1, mid);
      return;
    }
    if (byStaff) {
      // Как считать эту позицию, в каталоге не указано — решает владелец (сотруднику вопрос о пересчёте не задаём).
      supplyTgEdit_(st.chatId, mid, supplyDocHeader_(st.doc) + '\n⏳ «' + supplyEsc_(line.docName) + '» → ' + supplyEsc_(ing.name) +
        ' — уточняю у владельца, как считать');
      st.ownerMsgId = null;
      st.itemAsk = 'owner';
      st.itemOwnerN = st.pendingN;
      supplyOwnerAskItem_(st, st.pendingN, ing.name);
      return;
    }
    st.pendingIng = ing;
    st.step = 'owner_item_mode';
    supplyStateSet_(st.chatId, st);
    var kb = [[{ text: 'Прямо (1:1)', callback_data: 'sup:md:' + st.sid + ':d' }],
              [{ text: 'Коэффициент', callback_data: 'sup:md:' + st.sid + ':c' }]];
    if (ing.unit === 'шт') kb.push([{ text: 'Ввод штук', callback_data: 'sup:md:' + st.sid + ':p' }]);
    kb.push([{ text: '❌ Отменить документ', callback_data: 'sup:ocancel:' + st.sid }]);
    supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\n«' + supplyEsc_(line.docName) + '» → ' + supplyEsc_(ing.name) +
      ' ' + supplyKindMark_(ing.kind) + ' (' + supplyEsc_(ing.unit) + ').\nВ документе единица «' + supplyEsc_(line.item.unit || '—') +
      '». Как пересчитывать в единицы склада?', kb);
    return;
  }
  if (action === 'md') {
    if (st.step !== 'owner_item_mode' || !st.pendingIng) return;
    var pend = st.pendingIng;
    if (arg === 'd') {
      supplyOwnerSaveItem_(st, st.pendingN, pend, SUPPLY_CONST.MODE_DIRECT, 1, mid);
    } else if (arg === 'p' && pend.unit === 'шт') {
      supplyOwnerSaveItem_(st, st.pendingN, pend, SUPPLY_CONST.MODE_PIECES, null, mid);
    } else if (arg === 'c') {
      st.step = 'owner_item_coef';
      supplyStateSet_(st.chatId, st);
      var ln = st.match.lines[st.pendingN - 1];
      supplyTgEdit_(owner, mid, supplyDocHeader_(st.doc) + '\n«' + supplyEsc_(ln.docName) + '» → ' + supplyEsc_(pend.name));
      supplyTgSend_(owner, 'Введите коэффициент: сколько ' + supplyEsc_(pend.unit) + ' в 1 ' +
        supplyEsc_(ln.item.unit || 'единице документа') + ' (например, 0,9).');
    }
  }
}

// ---------------------------------------------------------------------------
// Текст владельца
// ---------------------------------------------------------------------------

/** Документ, который ждёт текстового ответа владельца (поиск, коэффициент); own — состояние в чате владельца. */
function supplyOwnerTextState_(own) {
  if (own && SUPPLY_OWNER_TEXT_STEPS.indexOf(own.step) !== -1 && own.itemAsk !== 'staff') return own;
  var best = null;
  supplyStateAll_().forEach(function (x) {
    if (SUPPLY_OWNER_TEXT_STEPS.indexOf(x.state.step) === -1) return;
    if (x.state.itemAsk === 'staff') return; // поиск ведёт сотрудник в своём чате
    if (!best || x.updated > best.updated) best = x;
  });
  return best ? best.state : null;
}

function supplyOwnerOnText_(st, text) {
  var owner = supplyOwnerChat_();

  if (st.step === 'owner_supplier_search') {
    var list = supplySupplierSearch_(text, SUPPLY_SUPPLIERS_PER_PAGE);
    if (!list.length) {
      supplyTgSend_(owner, 'По «' + supplyEsc_(text) + '» ничего не найдено. Введите другое слово.');
      return;
    }
    st.step = 'owner_supplier';
    var v = supplyOwnerSupplierView_(st, 0, list, true);
    supplyOwnerSend_(st, v.text, v.keyboard);
    return;
  }

  if (st.step === 'owner_item_search') {
    supplyOwnerAskItem_(st, st.pendingN, text);
    return;
  }

  if (st.step === 'owner_item_coef') {
    var k = supplyNum_(text);
    if (k === null || !(k > 0)) {
      supplyTgSend_(owner, 'Введите число больше нуля, например 0,9.');
      return;
    }
    supplyOwnerSaveItem_(st, st.pendingN, st.pendingIng, SUPPLY_CONST.MODE_COEF, k, null);
  }
}
