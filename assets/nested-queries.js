(() => {
  "use strict";
  const node = typeof module === "object" && module.exports;
  const text = node ? require("./query-text.js") : window.KeySortQueryText;
  const phraseKey = phrase => phrase.normalize("NFC").trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru-RU");
  const words = phrase => text.words(phrase, true);

  function readRows(raw) {
    const rows = new Map();
    for (const line of raw.split(/\r?\n/u)) {
      if (/^\s*"?(?:запрос|фраза|ключевое слово)"?\s*[,;\t]\s*"?частотность"?\s*$/iu.test(line)) continue;
      const { phrase, frequency } = text.splitFrequency(line.replace(/([,;\t]\s*)"([\d \u00a0\u202f]+)"\s*$/u, "$1$2"));
      const clean = phrase.trim().replace(/^"(.*)"$/u, "$1").trim();
      const key = phraseKey(clean);
      if (!words(key).length) continue;
      const count = frequency === "" ? null : Number(frequency);
      if (!rows.has(key) || (count !== null && count > (rows.get(key).count ?? -1))) {
        rows.set(key, { key, phrase: clean, count });
      }
    }
    return [...rows.values()];
  }

  function buildIndex(rows, analyses) {
    const entries = new Map();
    const postings = new Map();
    const terms = phrase => new Set(words(phrase).flatMap(word => {
      const item = analyses.get(word);
      if (item?.pos === "PREP" || text.isPreposition(word)) return [];
      return [item?.lemma || word];
    }));
    for (const row of rows) {
      const entry = { ...row, terms: terms(row.phrase) };
      entries.set(row.key, entry);
      for (const term of entry.terms) {
        if (!postings.has(term)) postings.set(term, new Set());
        postings.get(term).add(entry);
      }
    }
    function descendants(queryTerms) {
      if (!queryTerms.size) return [];
      const required = [...queryTerms];
      const lists = required.map(term => postings.get(term));
      if (lists.some(list => !list)) return [];
      const smallest = lists.reduce((a, b) => a.size <= b.size ? a : b);
      return [...smallest].filter(entry => entry.terms.size > queryTerms.size &&
        required.every(term => entry.terms.has(term)));
    }
    return { terms, entries, descendants };
  }

  function directChildren(matches) {
    const ordered = [...matches].sort((a, b) => a.terms.size - b.terms.size);
    const children = [];
    let currentSize = 0;
    let shorterCount = 0;
    for (const entry of ordered) {
      if (entry.terms.size !== currentSize) {
        currentSize = entry.terms.size;
        shorterCount = children.length;
      }
      if (!children.slice(0, shorterCount).some(parent =>
        [...parent.terms].every(term => entry.terms.has(term)))) children.push(entry);
    }
    return children;
  }

  function statistics(matches, marks) {
    const counts = { target: 0, irrelevant: 0, unchecked: 0 };
    for (const { key } of matches) counts[marks.get(key) || "unchecked"] += 1;
    const checked = counts.target + counts.irrelevant;
    return { ...counts, checked, share: checked ? counts.irrelevant / checked : -1 };
  }

  if (node) {
    module.exports = { readRows, buildIndex, directChildren, statistics };
    return;
  }

  const api = window.KeySortServices;
  const el = id => document.getElementById(id);
  const format = new Intl.NumberFormat("ru-RU");
  const percent = new Intl.NumberFormat("ru-RU", { style: "percent", maximumFractionDigits: 1 });
  const marks = new Map();
  const analyses = new Map();
  const markOptions = [["unchecked", "Не проверено"], ["target", "Целевой"], ["irrelevant", "Нецелевой"]];
  let index;
  let results = [];
  let sharedRows = new Set();

  async function loadAnalyses(rows) {
    const requested = [...new Set(rows.flatMap(row => words(row.phrase)))];
    const missing = requested.filter(word => /[а-яё]/u.test(word) && !analyses.has(word));
    for (let offset = 0; offset < missing.length; offset += 1000) {
      if (offset) await new Promise(resolve => setTimeout(resolve, 350));
      const response = await fetch("/api/lemmatize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ words: missing.slice(offset, offset + 1000) })
      });
      if (!response.ok) throw new Error(`Словарь временно недоступен (HTTP ${response.status}).`);
      for (const [word, analysis] of Object.entries((await response.json()).analyses)) analyses.set(word, analysis);
    }
  }

  const rendered = new Map();
  function updateCounts() {
    for (const record of results) {
      record.stats = statistics(record.matches, marks);
      const cells = rendered.get(record);
      if (!cells) continue;
      const { target, irrelevant, unchecked, checked, share } = record.stats;
      cells[0].textContent = format.format(target);
      cells[1].textContent = checked ? `${format.format(irrelevant)} (${percent.format(share)})` : format.format(irrelevant);
      cells[2].textContent = format.format(unchecked);
    }
    el("nestedTotal").textContent = `Уникальных вложенных фраз по всем ключам: ${format.format(sharedRows.size)}.`;
  }

  function branch(matches) {
    const list = document.createElement("ul");
    for (const entry of directChildren(matches)) {
      const item = document.createElement("li");
      const row = document.createElement("div");
      row.className = "nested-branch-row";
      const caption = document.createElement("span");
      caption.textContent = entry.count === null ? entry.phrase : `${entry.phrase} · ${format.format(entry.count)}`;
      const mark = document.createElement("select");
      mark.setAttribute("aria-label", `Оценка фразы «${entry.phrase}»`);
      for (const [value, label] of markOptions) mark.add(new Option(label, value));
      mark.value = marks.get(entry.key) || "unchecked";
      mark.dataset.markKey = entry.key;
      mark.addEventListener("change", () => {
        if (mark.value === "unchecked") marks.delete(entry.key);
        else marks.set(entry.key, mark.value);
        for (const duplicate of document.querySelectorAll("[data-mark-key]")) {
          if (duplicate.dataset.markKey === entry.key) duplicate.value = mark.value;
        }
        updateCounts();
        sortRows();
      });
      const children = index.descendants(entry.terms);
      if (children.length) {
        const details = folded(caption, children);
        row.append(details, mark);
      } else {
        row.append(caption, mark);
      }
      item.append(row);
      list.append(item);
    }
    return list;
  }

  function folded(caption, matches) {
    const details = document.createElement("details");
    const summary = document.createElement("summary");
    summary.append(caption);
    details.append(summary);
    function open() {
      if (!details.open) return;
      details.removeEventListener("toggle", open);
      details.append(branch(matches));
    }
    details.addEventListener("toggle", open);
    return details;
  }

  function sortRows() {
    const filter = el("nestedFilter").value;
    const byShare = el("nestedSort").value === "irrelevant";
    const ordered = results.filter(({ matches }) =>
      filter === "all" || Boolean(matches.length) === (filter === "with")
    ).sort((a, b) => (byShare ? b.stats.share - a.stats.share : 0) ||
      b.matches.length - a.matches.length || a.phrase.localeCompare(b.phrase, "ru"));
    const tbody = el("nestedRows");
    const order = new Set(ordered);
    for (const [record, cells] of rendered) cells[0].parentElement.hidden = !order.has(record);
    for (const record of ordered) tbody.append(rendered.get(record)[0].parentElement);
  }

  function render() {
    rendered.clear();
    const fragment = document.createDocumentFragment();
    for (const record of results) {
      const row = document.createElement("tr");
      const name = row.insertCell();
      if (record.matches.length) name.append(folded(record.phrase, record.matches));
      else name.textContent = record.phrase;
      row.insertCell().textContent = record.matches.length ? format.format(record.matches.length) : "Не найдено в выгрузке";
      rendered.set(record, [row.insertCell(), row.insertCell(), row.insertCell()]);
      fragment.append(row);
    }
    el("nestedRows").replaceChildren(fragment);
    updateCounts();
    sortRows();
  }

  el("nestedForm").addEventListener("submit", async event => {
    event.preventDefault();
    const run = el("nestedRun");
    if (run.disabled) return;
    const status = el("nestedStatus");
    const checks = readRows(el("nestedKeys").value);
    const corpus = readRows(el("nestedCorpus").value);
    if (!checks.length || !corpus.length) {
      api.setStatus(status, "Вставьте фразы в оба поля.", true);
      return;
    }
    run.disabled = true;
    el("nestedResult").hidden = true;
    api.setStatus(status, "Проверяем словоформы…");
    try {
      await loadAnalyses([...checks, ...corpus]);
      index = buildIndex(corpus, analyses);
      results = checks.map(row => ({ ...row, matches: index.descendants(index.terms(row.phrase)) }));
      sharedRows = new Set(results.flatMap(row => row.matches.map(match => match.key)));
      render();
      el("nestedResult").hidden = false;
      api.setStatus(status, "");
    } catch (error) {
      api.setStatus(status, error.message, true);
    } finally {
      run.disabled = false;
    }
  });
  el("nestedSort").addEventListener("change", sortRows);
  el("nestedFilter").addEventListener("change", sortRows);
})();
