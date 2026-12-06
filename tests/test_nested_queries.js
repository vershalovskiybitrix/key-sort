"use strict";
const assert = require("node:assert/strict");
const { readRows, buildIndex, directChildren, statistics } = require("../assets/nested-queries.js");

const rows = readRows([
  '"запрос","частотность"',
  '"Габ с арендатором в Москве","120"',
  "габ с арендатором в москве;80",
  "габ арендатор купить\t22",
  "габ с арендаторами в москве купить\t12",
  "габ арендатор",
  "габ фото чай"
].join("\n"));
assert.equal(rows.length, 5);
assert.equal(rows[0].count, 120);
assert.equal(rows[4].count, null);
const index = buildIndex(rows, new Map([
  ["арендатором", { lemma: "арендатор" }],
  ["арендаторами", { lemma: "арендатор" }],
  ["москве", { lemma: "москва" }]
]));
const descendants = phrase => index.descendants(index.terms(phrase));
const rental = descendants("арендатор габ");
assert.equal(rental.length, 3);
assert.equal(directChildren(rental).length, 2);
assert.equal(descendants("габ москва").length, 2);
assert.equal(descendants("габ арендатор купить").length, 1);
assert.equal(descendants("габ москва арендатор").length, 1);
assert.deepEqual(descendants("габ спб"), []);
assert.deepEqual(descendants("в"), []);
const marks = new Map([[rental[0].key, "target"], [rental[2].key, "irrelevant"]]);
assert.deepEqual(statistics(rental, marks), { target: 1, irrelevant: 1, unchecked: 1, checked: 2, share: 0.5 });
assert.equal(statistics(descendants("габ москва"), marks).irrelevant, 1);
console.log("nested queries: ok");
