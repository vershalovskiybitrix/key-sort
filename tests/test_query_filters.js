"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const source = fs.readFileSync(path.join(__dirname, "..", "assets", "app.js"), "utf8");

const specialRules = source.slice(source.indexOf("    const SPECIAL_FILTER_VERSION"), source.indexOf("    const manualGroups"));
const getWords = require("../assets/query-text.js").words;
const { groups, restoreSpecialTerms } = new Function(specialRules + "return { groups: SPECIAL_GROUPS, restoreSpecialTerms };")();
const geo = groups.geo.terms.split("\n");
assert.ok(["аджария", "новгород", "йошкар", "москва", "тверь", "благовещенский"].every(term => geo.includes(term)));
assert.ok(["семей", "россия", "рф", "сибирь", "европа", "нижний", "великий"].every(term => !geo.includes(term)));
assert.ok(geo.every(term => term === term.toLowerCase() && getWords(term).length <= 2));
assert.ok(groups.conversion.terms.split("\n").includes("запись"));
assert.ok(geo.includes("спб"));
assert.ok(geo.includes("петербургский"));
const regionalTerms = "самара\nбашкортостан\nбашкоростан";
const newGeoNames = "питер\nекат\nнск\nрк\nрб\nмосковской\nорск\n" + regionalTerms;
assert.ok(newGeoNames.split("\n").every(term => geo.includes(term)));
assert.equal(restoreSpecialTerms({ special: "geo", filterVersion: 3, terms: "петербург\nсвой город" }), "петербург\nсвой город\nспб\nпетербургский\n" + newGeoNames);
assert.equal(restoreSpecialTerms({ special: "geo", filterVersion: 4, terms: "спб\nсвой город" }), "спб\nсвой город\nпетербургский\n" + newGeoNames);
assert.equal(restoreSpecialTerms({ special: "geo", filterVersion: 5, terms: "ПИТЕР\nсвой город" }), "ПИТЕР\nсвой город\nекат\nнск\nрк\nрб\nмосковской\nорск\n" + regionalTerms);
assert.equal(restoreSpecialTerms({ special: "geo", filterVersion: 6, terms: "ОРСК\nсвой город" }), "ОРСК\nсвой город\nмосковской\n" + regionalTerms);
assert.equal(restoreSpecialTerms({ special: "geo", filterVersion: 7, terms: "Самара" }), "Самара\nбашкортостан\nбашкоростан");
assert.deepEqual(groups.money.terms.split("\n"), ["цена", "стоимость", "сколько стоит"]);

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

const focusCalls = [];
const cell = {
  getBoundingClientRect: () => ({ top: 310, bottom: 334, left: 20, right: 44 }),
  focus: options => focusCalls.push(options)
};
const viewport = {
  scrollTop: 100,
  scrollLeft: 0,
  getBoundingClientRect: () => ({ top: 10, bottom: 330, left: 10, right: 300 }),
  querySelector: selector => selector === ".query-row-header" ? { offsetHeight: 30 } : cell
};
new Function("clickableOutput", extractFunction("focusGroupCell") + "focusGroupCell(0, 0);")(viewport);
assert.equal(viewport.scrollTop, 104);
assert.deepEqual(focusCalls.pop(), { preventScroll: true });

const toggleSortedRow = new Function("focusGroupCell", `
  let lastVisible = [{ id: "second" }, { id: "first" }];
  let assignments = {};
  let lastRenderedClickable;
  const manualGroups = () => [{ id: "group" }];
  const performHistoryAction = change => change();
  const recalculate = () => { lastVisible = lastVisible.filter(row => !assignments[row.id]); };
  ${extractFunction("toggleGroup")}
  return (row, column) => { toggleGroup(row, column); return assignments; };
`)((row, column) => focusCalls.push([row, column]));
assert.deepEqual(toggleSortedRow(0, 0), { second: "group" });
assert.deepEqual(focusCalls, [[0, 0]]);
assert.deepEqual(toggleSortedRow(0, 0), { second: "group", first: "group" });
assert.deepEqual(focusCalls, [[0, 0]]);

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
