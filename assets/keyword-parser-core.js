((root, factory) => {
  const core = factory();
  if (typeof module === "object" && module.exports) module.exports = core;
  if (root) root.KeySortKeywordParserCore = core;
})(typeof window === "undefined" ? globalThis : window, () => {
  "use strict";

  const clean = value => String(value || "").trim().replace(/\s+/g, " ");
  const chars = value => Array.from(value).length;
  const queryText = typeof module === "object" && module.exports ? require("./query-text.js") : window.KeySortQueryText;
  const words = value => queryText.words(clean(value), true);
  const groupEnds = { '"': '"', "[": "]", "(": ")" };

  function groupEnd(text, start) {
    const stack = [groupEnds[text[start]]];
    for (let index = start + 1; index < text.length; index += 1) {
      const character = text[index];
      const expected = stack[stack.length - 1];
      if (character === expected) {
        stack.pop();
        if (!stack.length) return index + 1;
      } else if (expected !== '"' && groupEnds[character]) {
        stack.push(groupEnds[character]);
      }
    }
    return text.length;
  }

  function minusWords(value) {
    const text = clean(value).normalize("NFC").toLocaleLowerCase("ru-RU");
    const tokens = /["[(]|(?:!\s*)?[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+|\.\d+)*/gu;
    const result = [];
    for (let match; (match = tokens.exec(text));) {
      if (groupEnds[match[0]]) tokens.lastIndex = groupEnd(text, match.index);
      result.push(text.slice(match.index, tokens.lastIndex).replace(/^!\s*/u, "!"));
    }
    return result;
  }
  const unique = values => [...new Set(values.map(clean).filter(Boolean))];

  function parseRequest(query, minusText) {
    const positive = [];
    const negative = [];
    const text = clean(query);
    const tokens = /\S+/gu;
    for (let match; (match = tokens.exec(text));) {
      const token = match[0];
      if (!token.startsWith("-") || token.length === 1) {
        if (groupEnds[token[0]]) tokens.lastIndex = groupEnd(text, match.index);
        positive.push(text.slice(match.index, tokens.lastIndex));
        continue;
      }
      const start = match.index + 1;
      if (groupEnds[text[start]]) tokens.lastIndex = groupEnd(text, start);
      negative.push(...minusWords(text.slice(start, tokens.lastIndex)));
    }
    negative.push(...minusWords(minusText));
    return { basePhrase: clean(positive.join(" ")), userMinusWords: unique(negative) };
  }

  const QUERY_LIMIT = 399;
  function buildQuery(basePhrase, pathWords, userMinusWords, automaticMinusWords, limit = QUERY_LIMIT) {
    const positive = clean([basePhrase, ...pathWords].join(" "));
    if (!positive) throw new Error("Введите запрос.");
    if (chars(positive) > limit) throw new Error(`Положительная часть запроса длиннее ${limit} символов.`);
    let query = positive;
    const positiveWords = new Set(words(positive));
    const added = new Set();
    const append = word => {
      const normalized = clean(word).toLowerCase();
      if (!normalized || added.has(normalized) || positiveWords.has(normalized.replace(/^!/u, ""))) return true;
      const candidate = `${query} -${normalized}`;
      if (chars(candidate) > limit) return false;
      query = candidate;
      added.add(normalized);
      return true;
    };
    for (const word of unique(userMinusWords)) {
      if (!append(word)) break;
    }
    for (const word of unique(automaticMinusWords)) append(word);
    return query;
  }

  function rankCandidates(rows, lemmaByWord, excludedKeys, count = 20) {
    const stats = new Map();
    for (const row of rows) {
      const seen = new Set();
      for (const word of words(row.phrase)) {
        const analysis = lemmaByWord[word];
        if (!analysis || !analysis.key || excludedKeys.has(analysis.key) || seen.has(analysis.key)) continue;
        seen.add(analysis.key);
        const item = stats.get(analysis.key) || { key: analysis.key, lemma: analysis.lemma || word, frequency: 0, phrases: 0 };
        item.frequency += Number(row.count || 0);
        item.phrases += 1;
        stats.set(analysis.key, item);
      }
    }
    const values = [...stats.values()];
    const byFrequency = [...values].sort((a, b) => b.frequency - a.frequency || b.phrases - a.phrases || a.lemma.localeCompare(b.lemma, "ru"));
    const byPhrases = [...values].sort((a, b) => b.phrases - a.phrases || b.frequency - a.frequency || a.lemma.localeCompare(b.lemma, "ru"));
    const selected = byFrequency.slice(0, count);
    const selectedKeys = new Set(selected.map(item => item.key));
    for (const item of byPhrases) {
      if (selectedKeys.has(item.key)) continue;
      selected.push(item);
      selectedKeys.add(item.key);
      if (selected.length >= count * 2) break;
    }
    for (let index = 0; index < values.length; index += 1) {
      for (const item of [byFrequency[index], byPhrases[index]]) {
        if (selectedKeys.has(item.key)) continue;
        selectedKeys.add(item.key);
        selected.push(item);
      }
    }
    return selected;
  }

  function planLevel(frontier, candidates, settings) {
    const tasks = new Map();
    for (const parent of frontier) {
      const base = buildQuery(settings.basePhrase, parent.pathWords, settings.userMinusWords, []);
      // One candidate is positive in each request and saves one minus character.
      let remaining = QUERY_LIMIT + 1 - chars(base);
      const usedKeys = new Set(parent.pathKeys);
      const usedWords = new Set([...words(settings.basePhrase), ...parent.pathWords, ...settings.userMinusWords.flatMap(words)]);
      const pool = [];
      for (const item of candidates) {
        const cost = chars(item.lemma) + 2;
        if (usedKeys.has(item.key) || usedWords.has(item.lemma) || cost > remaining) continue;
        pool.push(item);
        usedWords.add(item.lemma);
        remaining -= cost;
        if (remaining < 3) break;
      }
      for (const candidate of pool) {
        const pathWords = [...parent.pathWords, candidate.lemma].sort();
        const minuses = pool.filter(item => item !== candidate).map(item => item.lemma);
        const query = buildQuery(settings.basePhrase, pathWords, settings.userMinusWords, minuses);
        const pathKeys = [...usedKeys, candidate.key];
        if (!tasks.has(query)) tasks.set(query, { query, pathWords, pathKeys });
      }
    }
    return [...tasks.values()];
  }

  function mergeRows(target, incoming, changed) {
    for (const row of incoming || []) {
      const phrase = clean(row.phrase);
      if (!phrase) continue;
      const key = phrase.toLowerCase();
      const count = Number(row.count || 0);
      const previous = target.get(key);
      if (!previous || count > previous.count) {
        const item = { phrase, count };
        target.set(key, item);
        changed?.set(key, item);
      }
    }
    return target;
  }

  function branchComplete(rows, pageSize = 2000, threshold = 10) {
    if ((rows || []).length < pageSize) return true;
    return Math.min(...rows.map(row => Number(row.count || 0))) <= threshold;
  }

  return { QUERY_LIMIT, chars, words, unique, parseRequest, buildQuery, rankCandidates, planLevel, mergeRows, branchComplete };
});
