(() => {
  "use strict";
  const queryText = typeof module === "object" && module.exports ? require("./query-text.js") : window.KeySortQueryText;

  function queryWords(text) {
    return text.split(/\r?\n/u).flatMap(line => {
      if (/^запрос\s*[,;\t]\s*частотность\s*$/iu.test(line.trim())) return [];
      return queryText.words(queryText.splitFrequency(line).phrase, true);
    });
  }

  // Published Russian and English stop-word lists from Yandex Direct.
  // https://yandex.ru/support/direct/ru/keywords/keywords
  const yandexStopWords = new Set(`
    а вы которые мою но свои то
    будем да который моя о своим тобой
    будет для кто мы об своими тобою
    будешь до меня на один своих того
    буду его мне нам одна свой той
    будут ее мной нами одни свою только
    будь ей мною нас одним своя том
    будьте ему мог наш одними себе тому
    бы если моги наша одних себя тот
    был есть могите наше одно собой ту
    была еще могла нашего одного собою ты
    были ею могли нашей одной та у
    было же могло нашем одном так уже
    быть за могу нашему одному такая чего
    в и могут нашею одною такие чем
    вам из мое наши одну таким чему
    вами или моего нашим он такими что
    вас им моей нашими она таких чтобы
    весь ими моем наших они такого эта
    во их моему нашу оно такое эти
    вот к моею не от такой этим
    все как можем него по таком этими
    всего кем может нее при такому этих
    всей ко можете ней с такою это
    всем когда можешь нем сам такую этого
    всеми кого мои нему свое те этой
    всему ком моим нет своего тебе этом
    всех кому моими нею своей тебя этому
    всею которая моих ним своем тем этот
    всю которое мой ними своему теми эту
    вся которую мочь них своею тех я
    a be i on to
    about but if one was
    all by in or we
    an can is so what
    and do it that which
    any for my the will
    are from no ther with
    as have not they would
    at her of this you
  `.trim().split(/\s+/u));
  const isYandexStopWord = word => yandexStopWords.has(word.replaceAll("ё", "е"));

  function collect(target, irrelevant, analyses) {
    const lemma = word => analyses.get(word)?.lemma || word;
    const excluded = new Set(target.map(lemma));
    const counts = new Map();
    for (const word of irrelevant) {
      const id = lemma(word);
      if (excluded.has(id)) continue;
      if (!counts.has(id)) counts.set(id, { lemma: id, count: 0, countWithoutYandexStopWords: 0, adverbOrPronoun: false });
      const row = counts.get(id);
      const pos = analyses.get(word)?.pos;
      row.count += 1;
      if (!isYandexStopWord(word) && !isYandexStopWord(id)) {
        row.countWithoutYandexStopWords += 1;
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
    const visible = options.withoutYandexStopWords
      ? rows.map(row => ({ ...row, count: row.countWithoutYandexStopWords }))
      : rows;
    const filtered = visible.filter(row => row.count > 0 &&
      (!options.withoutAdverbsAndPronouns || !(row.adverbOrPronoun || adverbsAndPronouns.has(row.lemma))) &&
      (!options.repeatedOnly || row.count >= 2));
    if (options.withoutYandexStopWords) filtered.sort((a, b) => b.count - a.count || a.lemma.localeCompare(b.lemma, "ru"));
    return filtered;
  }

  function copyText(rows, withFrequency) {
    return rows.map(row => withFrequency ? `${row.lemma}\t${row.count}` : row.lemma).join("\n");
  }

  if (typeof module === "object" && module.exports) {
    module.exports = { queryWords, collect, visibleRows, copyText };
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
    withoutYandexStopWords: document.getElementById("collectWithoutYandexStopWords"),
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
    const irrelevant = queryWords(minuses.value);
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
      result = collect(target, irrelevant, analyses);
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
    optionFields.withoutYandexStopWords.checked = (saved?.withoutYandexStopWords ?? saved?.withoutPrepositions) === true;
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
