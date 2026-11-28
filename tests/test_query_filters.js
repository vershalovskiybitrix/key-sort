"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");

const specialRules = source.slice(source.indexOf("    const SPECIAL_FILTER_VERSION"), source.indexOf("    const manualGroups"));
const getWords = require("../assets/query-text.js").words;
const { SPECIAL_GROUPS, updatedSpecialTerms } = new Function("getWords",
  specialRules + "return { SPECIAL_GROUPS, updatedSpecialTerms };")(getWords);
const geoTerms = updatedSpecialTerms("geo",
  "Семей\nСтроитель\nКурган\nМосты\nнижний\nвеликий\nНижний Новгород\nВеликий Новгород\nБлаговещенск\nМой район");
assert.deepEqual(geoTerms.split("\n"), [
  "Нижний Новгород", "нижегородский", "нижегородец", "нижегородка",
  "Великий Новгород", "новгородский", "новгородец", "великом новгороде",
  "великого новгорода", "великому новгороду", "великим новгородом",
  "Благовещенск", "благовещенец", "благовещенка", "благовещенский", "Мой район"
]);
const conversionTerms = updatedSpecialTerms("conversion", SPECIAL_GROUPS.conversion.legacyTerms).split("\n");
assert.ok(["записываться", "бронирование", "доступный для заказа", "запись на приём"].every(word => conversionTerms.includes(word)));
assert.ok(!conversionTerms.includes("запись"));
const moneyTerms = updatedSpecialTerms("money", SPECIAL_GROUPS.money.legacyTerms).split("\n");
assert.ok(["скидка", "бесплатно", "платный", "предоплата", "сколько стоят", "ценовой"].every(word => moneyTerms.includes(word)));
assert.ok(!moneyTerms.includes("стоит"));
assert.deepEqual(updatedSpecialTerms("money", "особый тариф\nмой прайс").split("\n"), ["особый тариф", "мой прайс"]);

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found`);
  const bodyStart = source.indexOf("{", start);
  let depth = 0;
  for (let index = bodyStart; index < source.length; index++) {
    if (source[index] === "{") depth++;
    else if (source[index] === "}" && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`${name} is incomplete`);
}

const createFilter = new Function(
  "frequencyMode",
  "queryTextFilter",
  "frequencyFilterValue",
  "frequencyFilterOperator",
  "lengthChecks",
  "getWords",
  "window",
  `${extractFunction("activeLengths")}
   ${extractFunction("parseQueryLine")}
   ${extractFunction("activeQueryTextFilter")}
   ${extractFunction("activeFrequencyFilter")}
   ${extractFunction("visibleByFilters")}
   return visibleByFilters;`
);

const frequencyMode = { checked: true };
const queryTextFilter = { value: "" };
const frequencyFilterValue = { value: "" };
const frequencyFilterOperator = { value: "gt" };
const filter = createFilter(
  frequencyMode,
  queryTextFilter,
  frequencyFilterValue,
  frequencyFilterOperator,
  [],
  text => text.trim().split(/\s+/u).filter(Boolean),
  { KeySortQueryText: require("../assets/query-text.js") }
);
const rows = [
  { id: "1", line: "вопросы психологу\t52 723" },
  { id: "2", line: "бесплатный психолог\t51 569" },
  { id: "3", line: "психолог для детей\t47 957" },
  { id: "4", line: "психолог москва\t41 800" },
  { id: "5", line: "психологический 2026" }
];

queryTextFilter.value = "ДЛЯ детей";
assert.deepEqual(filter(rows).map(row => row.id), ["3"]);

queryTextFilter.value = "";
frequencyFilterValue.value = "47957";
frequencyFilterOperator.value = "gt";
assert.deepEqual(filter(rows).map(row => row.id), ["1", "2"]);

frequencyFilterOperator.value = "lt";
assert.deepEqual(filter(rows).map(row => row.id), ["4"]);

frequencyMode.checked = false;
assert.deepEqual(filter(rows).map(row => row.id), ["1", "2", "3", "4", "5"]);

const lengthFilter = createFilter(
  { checked: true },
  { value: "" },
  { value: "" },
  { value: "gt" },
  [{ checked: true, dataset: { queryLength: "3" } }],
  text => text.trim().split(/\s+/u).filter(Boolean),
  { KeySortQueryText: require("../assets/query-text.js") }
);
assert.deepEqual(lengthFilter(rows).map(row => row.id), ["3"]);

const queryFilterControl = { value: "" };
let recalculations = 0;
const createQueryFilterSetter = new Function(
  "queryTextFilter",
  "performHistoryAction",
  "recalculate",
  `let lastRenderedClickable = "cached";
   ${extractFunction("setQueryTextFilter")}
   return {
     setQueryTextFilter,
     cached: () => lastRenderedClickable
   };`
);
const queryFilterSetter = createQueryFilterSetter(
  queryFilterControl,
  change => { change(); return true; },
  () => { recalculations++; }
);
queryFilterSetter.setQueryTextFilter("психолог");
assert.equal(queryFilterControl.value, "психолог");
assert.equal(queryFilterSetter.cached(), null);
assert.equal(recalculations, 1);
queryFilterSetter.setQueryTextFilter("");
assert.equal(queryFilterControl.value, "");
assert.equal(recalculations, 2);

console.log("query filter tests passed");
