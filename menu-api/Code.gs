/**
 * Good Dog — Menu API (отдельный, изолированный Apps Script)
 * ----------------------------------------------------------
 * Отдаёт меню Poster приложению «Закрытие смены» (zakrytie.html),
 * чтобы список списания подтягивался сам. Новую позицию добавили в Poster —
 * она появляется в списании при следующем открытии приложения. Без правок кода.
 *
 * Изоляция: этот проект НЕ связан с ботом накладных и webhook'ом отчёта смены.
 * Если здесь что-то сломается — на рабочие системы это не влияет.
 *
 * НАСТРОЙКА (один раз):
 *   1. Настройки проекта → Свойства скрипта → добавить:
 *        POSTER_TOKEN = <токен Poster>  (тот же, что в проекте учёта; только чтение)
 *   2. Развернуть → Новое развёртывание → тип «Веб-приложение»
 *        Выполнять от имени: Я
 *        Доступ: Все (All / anyone)
 *   3. Скопировать URL веб-приложения (…/exec) и прислать его в чат.
 *
 * Ответ — JSONP (?callback=...), чтобы работать со статичного сайта GitHub Pages
 * без проблем CORS. Данные кэшируются на 10 минут.
 */

var POSTER_HOST = 'good-dog2.joinposter.com';
var MENU_CACHE_KEY = 'GD_MENU_JSON';
var MENU_CACHE_TTL = 600; // секунд (10 минут)

// Категории Poster, которые НЕ показываем в списании (служебные, комбо, допы).
// Сравнение без учёта регистра. Чтобы вернуть категорию — убери её из списка.
var EXCLUDE_CATEGORIES = [
  'Top screen',
  'Позиции для комбо',
  'Холодные напитки',
  'Комбо',
  'Допы'
];

function doGet(e) {
  var p = (e && e.parameter) || {};
  var callback = p.callback || '';
  var force = p.force === '1';
  var payload;
  try {
    payload = { ok: true, generatedAt: new Date().toISOString(), groups: menuGroups_(force) };
  } catch (err) {
    payload = { ok: false, error: String((err && err.message) || err) };
  }
  return reply_(payload, callback);
}

/** JSONP, если передан валидный callback; иначе обычный JSON. */
function reply_(obj, callback) {
  var json = JSON.stringify(obj);
  if (callback && /^[A-Za-z_$][\w$.]*$/.test(callback)) {
    return ContentService.createTextOutput(callback + '(' + json + ');')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(json)
    .setMimeType(ContentService.MimeType.JSON);
}

/** Меню Poster → группы по категориям с полями для списания в приложении. */
function menuGroups_(force) {
  var cache = CacheService.getScriptCache();
  if (!force) {
    var hit = cache.get(MENU_CACHE_KEY);
    if (hit) { try { return JSON.parse(hit); } catch (e) {} }
  }

  // В Poster блюда (тех.карты) и товары запрашиваются раздельно:
  //   type=batchtickets → блюда/тех.карты (кофе, хот-доги…) → списываются как тех.карта (app type '2')
  //   type=products     → товары (вода, напитки…)          → списываются как товар     (app type '1')
  var dishes = posterCall_('menu.getProducts', { type: 'batchtickets' }) || [];
  var goods  = posterCall_('menu.getProducts', { type: 'products' }) || [];
  var categories = posterCall_('menu.getCategories', {}) || [];

  var catName = {};
  categories.forEach(function (c) {
    catName[String(c.category_id)] = String(c.category_name || '');
  });

  var exclude = {};
  EXCLUDE_CATEGORIES.forEach(function (c) { exclude[String(c).toLowerCase().trim()] = true; });

  var order = [];     // порядок групп
  var byGroup = {};
  function addItem(p, appType) {
    if (String(p.hidden) === '1') return;        // скрытые в меню пропускаем
    var id = String(p.product_id || p.dish_id || '');
    var name = String(p.product_name || p.dish_name || '').trim();
    if (!id || !name) return;
    var cat = catName[String(p.menu_category_id)] || String(p.category_name || '') || 'Прочее';
    if (exclude[cat.toLowerCase().trim()]) return;  // служебные/исключённые категории
    var hd = /хот[\s-]*дог|hot/i.test(cat);       // хот-доги требуют выбора сосиски
    var item = { name: name, id: id, type: appType };
    if (hd) item.hd = true;
    if (!byGroup[cat]) { byGroup[cat] = []; order.push(cat); }
    byGroup[cat].push(item);
  }
  dishes.forEach(function (p) { addItem(p, '2'); });
  goods.forEach(function (p) { addItem(p, '1'); });

  var groups = order.map(function (c) { return { group: c, items: byGroup[c] }; });
  try { cache.put(MENU_CACHE_KEY, JSON.stringify(groups), MENU_CACHE_TTL); } catch (e) {}
  return groups;
}

/** GET к Poster. Токен из Script Properties, наружу не отдаётся. Возвращает data.response. */
function posterCall_(method, params) {
  var token = PropertiesService.getScriptProperties().getProperty('POSTER_TOKEN');
  if (!token) throw new Error('Не задано свойство POSTER_TOKEN');
  var q = ['token=' + encodeURIComponent(token)];
  Object.keys(params || {}).forEach(function (k) {
    q.push(encodeURIComponent(k) + '=' + encodeURIComponent(params[k]));
  });
  var resp = UrlFetchApp.fetch('https://' + POSTER_HOST + '/api/' + method + '?' + q.join('&'),
    { muteHttpExceptions: true });
  var data;
  try { data = JSON.parse(resp.getContentText()); } catch (e) { data = null; }
  if (resp.getResponseCode() !== 200 || !data || data.error || data.response === undefined) {
    throw new Error('Poster ' + method + ' HTTP ' + resp.getResponseCode());
  }
  return data.response;
}

/** Ручная проверка: запусти и посмотри лог — сколько групп и позиций вернулось. */
function testMenu() {
  var g = menuGroups_(true);
  var total = g.reduce(function (s, x) { return s + x.items.length; }, 0);
  Logger.log('Групп: ' + g.length + ', позиций: ' + total);
  g.forEach(function (x) { Logger.log(x.group + ': ' + x.items.length); });
}
