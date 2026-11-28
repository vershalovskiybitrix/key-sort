(() => {
  "use strict";
  const queryText = typeof module === "object" && module.exports ? require("./query-text.js") : window.KeySortQueryText;

  function queryLines(text) {
    return text.split(/\r?\n/u).map(line => {
      if (/^запрос\s*[,;\t]\s*частотность\s*$/iu.test(line.trim())) return [];
      return queryText.words(queryText.splitFrequency(line).phrase, true);
    });
  }

  function queryWords(text) {
    return queryLines(text).flat();
  }

  const compoundPrepositions = new Set([
    "в адрес", "в виде", "в зависимости от", "в качестве", "в направлении", "в нарушение", "в отношении",
    "в отличие от", "в пользу", "в преддверии", "в продолжение", "в противовес", "в противоположность",
    "в рамках", "в расчёте на", "в расчете на", "в связи с", "в силу", "в случае", "в соответствии с",
    "в сравнении с", "в течение", "в целях", "во время", "во избежание", "во имя", "во исполнение", "во славу",
    "вплоть до", "за вычетом", "за исключением", "за недостаточностью", "за неимением", "за отсутствием",
    "за пределами", "за счёт", "за счет", "исходя из", "на основании", "на случай",
    "наравне с", "наряду с", "начиная с", "невзирая на", "независимо от", "несмотря на", "по адресу", "по истечении",
    "по мере", "по меркам", "по направлению к", "по отношению к", "по поводу", "по праву", "по причине", "по случаю",
    "по сравнению с", "по условиям", "под видом", "под предлогом", "при наличии", "при условии", "рядом с",
    "с поправкой на", "с учётом", "с учетом", "смотря по", "согласно с", "совместно с", "судя по"
  ]);

  function compoundPrepositionIndices(lines) {
    const indices = new Set();
    let offset = 0;
    for (const line of lines) {
      for (let index = 0; index < line.length; index++) {
        for (let size = 2; size <= 3; size++) {
          if (index + size > line.length || !compoundPrepositions.has(line.slice(index, index + size).join(" "))) continue;
          for (let part = index; part < index + size; part++) indices.add(offset + part);
        }
      }
      offset += line.length;
    }
    return indices;
  }

  function collect(target, irrelevant, analyses, compoundIndices = new Set()) {
    const lemma = word => analyses.get(word)?.lemma || word;
    const excluded = new Set(target.map(lemma));
    const counts = new Map();
    for (const [index, word] of irrelevant.entries()) {
      const id = lemma(word);
      if (excluded.has(id)) continue;
      if (!counts.has(id)) counts.set(id, { lemma: id, count: 0, countWithoutPrepositions: 0, adverbOrPronoun: false });
      const row = counts.get(id);
      const pos = analyses.get(word)?.pos;
      row.count += 1;
      if (!compoundIndices.has(index) && pos !== "PREP" && !queryText.isPreposition(word) && !queryText.isPreposition(id)) {
        row.countWithoutPrepositions += 1;
      }
      row.adverbOrPronoun ||= pos === "ADVB" || pos === "NPRO";
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.lemma.localeCompare(b.lemma, "ru"));
  }

  const adverbsAndPronouns = new Set([
    "как где куда откуда когда почему зачем какой который чей кто что",
    "я мы ты вы он она оно они мой наш твой ваш свой себя его её ее их",
    "это этот этого этом этим тот такой каждый весь некоторый любой другой сам самый столько",
    "так там тут уже"
  ].join(" ").split(" "));
  function visibleRows(rows, options) {
    const visible = options.withoutPrepositions
      ? rows.map(row => ({ ...row, count: row.countWithoutPrepositions }))
      : rows;
    const filtered = visible.filter(row => row.count > 0 &&
      (!options.withoutAdverbsAndPronouns || !(row.adverbOrPronoun || adverbsAndPronouns.has(row.lemma))) &&
      (!options.repeatedOnly || row.count >= 2));
    if (options.withoutPrepositions) filtered.sort((a, b) => b.count - a.count || a.lemma.localeCompare(b.lemma, "ru"));
    return filtered;
  }

  function copyText(rows, withFrequency) {
    return rows.map(row => withFrequency ? `${row.lemma}\t${row.count}` : row.lemma).join("\n");
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { queryWords, queryLines, compoundPrepositionIndices, collect, visibleRows, copyText };
    return;
  }

  const api = window.KeySortServices;
  const queries = document.getElementById("collectQueries");
  const minuses = document.getElementById("collectMinuses");
  const status = document.getElementById("collectStatus");
  const output = document.getElementById("collectResults");
  const copy = document.getElementById("collectCopy");
  const analyses = new Map();
  const optionFields = {
    withoutPrepositions: document.getElementById("collectWithoutPrepositions"),
    withoutAdverbsAndPronouns: document.getElementById("collectWithoutAdverbsAndPronouns"),
    repeatedOnly: document.getElementById("collectRepeatedOnly"),
    withFrequency: document.getElementById("collectWithFrequency")
  };
  const storageKey = "key-sort:minus-collect:copy-options";
  let result = [];
  let timer;
  let active;

  function options() {
    return Object.fromEntries(Object.entries(optionFields).map(([key, input]) => [key, input.checked]));
  }

  function render() {
    const rows = visibleRows(result, options());
    const fragment = document.createDocumentFragment();
    for (const row of rows) {
      const tr = document.createElement("tr");
      tr.insertCell().textContent = row.lemma;
      tr.insertCell().textContent = row.count;
      fragment.append(tr);
    }
    output.replaceChildren(fragment);
    copy.disabled = !rows.length;
  }

  async function calculate(signal) {
    const target = queryWords(queries.value);
    const irrelevantLines = queryLines(minuses.value);
    const irrelevant = irrelevantLines.flat();
    if (!target.length || !irrelevant.length) return;
    api.setStatus(status, "Проверка словоформ…");
    const tokens = new Set([...target, ...irrelevant]);
    const missing = [...tokens].filter(word => /[а-яё]/u.test(word) && !analyses.has(word));
    try {
      for (let index = 0; index < missing.length; index += 1000) {
        if (index) await new Promise(resolve => setTimeout(resolve, 350));
        if (signal.aborted) return;
        const response = await fetch("/api/lemmatize", {
          method: "POST", signal, headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ words: missing.slice(index, index + 1000) })
        });
        if (!response.ok) throw new Error(`Словарь недоступен (HTTP ${response.status}).`);
        for (const [word, analysis] of Object.entries((await response.json()).analyses)) analyses.set(word, analysis);
      }
      if (signal.aborted) return;
      result = collect(target, irrelevant, analyses, compoundPrepositionIndices(irrelevantLines));
      render();
      api.setStatus(status, result.length ? "" : "Подходящих минус-слов нет.");
    } catch (error) {
      if (!signal.aborted) api.setStatus(status, error.message, true);
    }
  }

  function changed() {
    clearTimeout(timer);
    active?.abort();
    result = [];
    render();
    api.setStatus(status, "");
    const controller = new AbortController();
    active = controller;
    timer = setTimeout(() => calculate(controller.signal), 350);
  }

  copy.addEventListener("click", async () => {
    try {
      const settings = options();
      const rows = visibleRows(result, settings);
      if (!rows.length) return;
      await navigator.clipboard.writeText(copyText(rows, settings.withFrequency));
      api.setStatus(status, "Минус-слова скопированы.");
    } catch (error) {
      api.setStatus(status, error.message, true);
    }
  });

  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    for (const [key, input] of Object.entries(optionFields)) input.checked = saved?.[key] === true;
  } catch {}

  for (const [key, input] of Object.entries(optionFields)) input.addEventListener("change", () => {
    if (key !== "withFrequency") render();
    try {
      localStorage.setItem(storageKey, JSON.stringify(options()));
    } catch {
      api.setStatus(status, "Не удалось сохранить настройки копирования.", true);
    }
  });

  const memory = api.pageMemory("minus-collect");
  const clear = document.getElementById("collectClear");
  const reportMemoryError = message => api.setStatus(status, message, true);

  function inputChanged() {
    changed();
    memory.save({ queries: queries.value, minuses: minuses.value })
      .catch(() => reportMemoryError("Не удалось сохранить поля."));
  }

  queries.addEventListener("input", inputChanged);
  minuses.addEventListener("input", inputChanged);
  clear.addEventListener("click", () => {
    queries.value = "";
    minuses.value = "";
    changed();
    memory.clear().catch(() => reportMemoryError("Не удалось удалить сохранённые поля."));
  });

  queries.readOnly = true;
  minuses.readOnly = true;
  memory.load().then(saved => {
    if (saved) {
      queries.value = saved.queries;
      minuses.value = saved.minuses;
    }
    changed();
  }).catch(() => reportMemoryError("Не удалось восстановить сохранённые поля.")).finally(() => {
    queries.readOnly = false;
    minuses.readOnly = false;
    clear.disabled = false;
  });
})();
