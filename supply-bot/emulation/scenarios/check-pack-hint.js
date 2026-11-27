// Подсказка веса пачки из названия (режим «спросить количество»).
const fs = require('fs'), vm = require('vm'), path = require('path');
const c = { console }; vm.createContext(c);
for (const f of ['SupplyConfig.gs', 'SupplySummary.gs', 'SupplyFlow.gs']) vm.runInContext(fs.readFileSync(path.join(__dirname, '../..', f), 'utf8'), c);
let fail = 0;
function eq(name, a, b) { if (a !== b) { fail++; console.log('FAIL ' + name + ': ' + a + ' != ' + b); } }
const W = c.supplyPackWeightFromName_;
eq('2кг*6шт', W('ХНЦ Кетчуп Томатный без коннектора 2кг*6шт', 'кг'), 2);
eq('1кг*6шт', W('Хайнц соус Барбекью нов балк 1кг*6шт', 'кг'), 1);
eq('500 г', W('Соус сырный 500 г', 'кг'), 0.5);
eq('1,5 л', W('Вода газ 1,5 л', 'л'), 1.5);
eq('500мл', W('Сливки 33% 500мл', 'л'), 0.5);
eq('нет веса', W('Сливки Простоквашино', 'л'), null);
eq('шт склад', W('Чай 100г', 'шт'), null);
const mk = (name, qty, mode, unit) => ({ name, docName: name, item: { qty }, entry: { mode, unit } });
const s1 = c.supplyAskSuggest_(mk('ХНЦ СНОРМ Горчичный ориг. без коннектора 2кг*6шт', 3, 'спросить количество', 'кг'));
eq('горчица 3×2', s1 && s1.total, 6);
eq('кетчуп 2×2', c.supplyAskSuggest_(mk('ХНЦ Кетчуп Томатный без коннектора 2кг*6шт', 2, 'спросить количество', 'кг')).total, 4);
eq('не тот режим', c.supplyAskSuggest_(mk('Огурцы 0,5кг', 2, 'банки', 'кг')), null);
eq('текст с подсказкой', /Если верно/.test(c.supplyAskText_(mk('Кетчуп 2кг', 2, 'спросить количество', 'кг'), s1)), true);
console.log('Подсказка веса пачки: провалено ' + fail);
process.exitCode = fail ? 1 : 0;
