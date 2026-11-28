((root) => {
  "use strict";
  const prepositions = new Set([
    "без безо в во для до за из изо из-за из-под к ко кроме меж между на над надо о об обо от ото перед передо пред предо по под подо при про ради с со сквозь среди средь у чрез через",
    "близ близь благодаря вдоль ввиду вместо вне внутри вкруг вокруг вслед вследствие включая вопреки исключая касательно мимо назло навстречу наверху накануне наперекор наподобие напротив насчёт насчет ниже выше около окрест окроме относительно поверх позади помимо поперёк поперек посередине посередь после посреди посредине посредством подобно подле против путём путем сверх свыше сбоку сзади согласно соответственно спустя супротив"
  ].join(" ").split(" "));
  function words(text, compound = false) {
    const pattern = compound ? /[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+|\.\d+)*/gu : /[\p{L}\p{N}]+(?:\.\d+)?/gu;
    return text.normalize("NFC").toLocaleLowerCase("ru-RU").match(pattern) || [];
  }
  function splitFrequency(line) {
    const match = line.match(/^(.*?)(?:\s*[,;]\s*|\t+)(\d(?:[\d \u00a0\u202f]*\d)?)\s*$/u);
    if (!match || !match[1].trim()) return { phrase: line, frequency: "" };
    return { phrase: match[1].trim(), frequency: match[2].replace(/[ \u00a0\u202f]/gu, "") };
  }
  const api = { words, splitFrequency, isPreposition: word => prepositions.has(word) };
  if (typeof module === "object" && module.exports) module.exports = api;
  else root.KeySortQueryText = api;
})(globalThis);
