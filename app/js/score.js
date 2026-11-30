// Tarkib scoring. Pure functions, no DOM. Used by the site and by tests.
// Thresholds: UK Department of Health / FSA front-of-pack guidance (2016), Tables 2 and 3.
// https://www.gov.uk/government/publications/front-of-pack-nutrition-labelling-guidance
// Daily limits: WHO salt < 5 g/day; reference intake sugars 90 g, salt 6 g (EU FIC Annex XIII).

export const THRESHOLDS = {
  food:  { fat: [3, 17.5], satfat: [1.5, 5], sugars: [5, 22.5], salt: [0.3, 1.5] },
  drink: { fat: [1.5, 8.75], satfat: [0.75, 2.5], sugars: [2.5, 11.25], salt: [0.3, 0.75] },
};

export const NUTRIENTS = ["sugars", "salt", "satfat", "fat"];

// Penalty weights for our own 0-100 score. The weights are our choice, the
// low/medium/high bands are the published ones. Shown openly on the "How it works" page.
export const WEIGHTS = {
  sugars: { medium: 10, high: 25 },
  salt:   { medium: 10, high: 25 },
  satfat: { medium: 8,  high: 20 },
  fat:    { medium: 4,  high: 10 },
};
// Sugary drinks: extra penalty on top of the FSA band, using the two sugar bands of the
// UK Soft Drinks Industry Levy (HMRC): 5 g/100 ml (lower) and 8 g/100 ml (higher).
// https://www.gov.uk/guidance/check-if-your-drink-is-liable-for-the-soft-drinks-industry-levy
export const SUGARY_DRINK = { lower: 5, higher: 8, penalty: { lower: 20, higher: 45 } };
export const ADDITIVE_PENALTY = { avoid: 15, caution: 8, note: 3, ok: 0 };
export const ADDITIVE_CAP = 35;

export const WHO_SALT_G = 5;      // WHO: less than 5 g salt per day for adults
export const RI_SUGARS_G = 90;    // EU reference intake, total sugars

export function band(kind, nutrient, value) {
  if (value === null || value === undefined || Number.isNaN(value)) return "unknown";
  const [lo, hi] = THRESHOLDS[kind][nutrient];
  if (value <= lo) return "low";
  if (value > hi) return "high";
  return "medium";
}

// Extract E-numbers from free text (Latin E or Cyrillic Е, "E 330", "E-330", "E330i", "Е 471").
export function extractENumbers(text) {
  if (!text) return [];
  const out = new Set();
  const re = /(?:^|[^A-Za-zА-Яа-я0-9])[EЕeе]\s?[-–]?\s?(\d{3,4})([a-fA-F])?(?:\s?\(?([ivx]{1,4})\)?)?(?![0-9])/g;
  let m;
  while ((m = re.exec(text)) !== null) {
    out.add("E" + m[1] + (m[2] ? m[2].toLowerCase() : ""));
  }
  return [...out];
}

// Match additives by E-number (with or without letter suffix) or by name alias.
export function findAdditives(text, additives) {
  const found = new Map();
  const codes = extractENumbers(text);
  const byCode = new Map(additives.map((a) => [a.code, a]));
  for (const c of codes) {
    const a = byCode.get(c) || byCode.get(c.replace(/[a-f]$/, ""));
    if (a) found.set(a.code, a);
    else found.set(c, { code: c, level: "unknown" });
  }
  const low = (text || "").toLowerCase();
  for (const a of additives) {
    for (const alias of a.aliases || []) {
      if (alias.length >= 5 && low.includes(alias.toLowerCase())) { found.set(a.code, a); break; }
    }
  }
  return [...found.values()];
}

export function scoreProduct({ kind = "food", nutr = {}, additives = [] }) {
  const reasons = [];
  let score = 100;
  const bands = {};
  let missing = 0;
  for (const n of NUTRIENTS) {
    const v = nutr[n];
    const b = band(kind, n, v);
    bands[n] = b;
    if (b === "unknown") { missing++; continue; }
    if (b === "medium" || b === "high") {
      const p = WEIGHTS[n][b];
      score -= p;
      reasons.push({ type: "nutrient", nutrient: n, band: b, value: v, limit: THRESHOLDS[kind][n][b === "high" ? 1 : 0], penalty: p });
    } else {
      reasons.push({ type: "nutrient", nutrient: n, band: b, value: v, limit: THRESHOLDS[kind][n][0], penalty: 0 });
    }
  }
  if (kind === "drink" && typeof nutr.sugars === "number" && nutr.sugars >= SUGARY_DRINK.lower) {
    const lvl = nutr.sugars >= SUGARY_DRINK.higher ? "higher" : "lower";
    const p = SUGARY_DRINK.penalty[lvl];
    score -= p;
    reasons.push({ type: "sdil", level: lvl, value: nutr.sugars, limit: SUGARY_DRINK[lvl], penalty: p });
  }
  let addPen = 0;
  for (const a of additives) {
    const p = ADDITIVE_PENALTY[a.level] || 0;
    if (p > 0) reasons.push({ type: "additive", code: a.code, level: a.level, penalty: p, additive: a });
    addPen += p;
  }
  score -= Math.min(addPen, ADDITIVE_CAP);
  score = Math.max(0, Math.min(100, Math.round(score)));
  reasons.sort((x, y) => y.penalty - x.penalty);
  return {
    score,
    // With 2+ of the 4 values unknown we do not show a grade: a high number would only mean "no data".
    grade: missing >= 2 ? "unknown" : grade(score),
    insufficient: missing >= 2,
    bands,
    complete: missing === 0,
    missing,
    reasons,
    additivePenalty: Math.min(addPen, ADDITIVE_CAP),
  };
}

export function grade(score) {
  if (score >= 75) return "good";
  if (score >= 50) return "fair";
  if (score >= 25) return "poor";
  return "bad";
}

// Share of a daily limit eaten in one pack, when the pack size is known.
export function packShare(nutr, packG) {
  if (!packG || packG <= 0) return null;
  const r = {};
  if (typeof nutr.salt === "number") r.saltWho = (nutr.salt * packG / 100) / WHO_SALT_G;
  if (typeof nutr.sugars === "number") r.sugarsRi = (nutr.sugars * packG / 100) / RI_SUGARS_G;
  return r;
}

// Personal warnings from a profile: { sugar, salt, child, animal }
export function personalWarnings(profile, result, additives, kind) {
  const w = [];
  if (!profile) return w;
  const b = result.bands;
  if (profile.sugar && (b.sugars === "high" || b.sugars === "medium")) w.push({ key: "sugar", band: b.sugars });
  if (profile.sugar && additives.some((a) => a.sweetener)) w.push({ key: "sweetener" });
  if (profile.salt && (b.salt === "high" || b.salt === "medium")) w.push({ key: "salt", band: b.salt });
  if (profile.child) {
    const cols = additives.filter((a) => a.child);
    if (cols.length) w.push({ key: "child", codes: cols.map((a) => a.code) });
    if (additives.some((a) => a.caffeine)) w.push({ key: "caffeine" });
  }
  if (profile.animal) {
    const an = additives.filter((a) => a.animal);
    if (an.length) w.push({ key: "animal", codes: an.map((a) => a.code) });
  }
  if (additives.some((a) => a.code === "E951")) w.push({ key: "pku" });
  return w;
}

// Nutrition numbers from label text (OCR or pasted). Returns grams per 100 g/ml when found.
export function parseNutrition(text) {
  if (!text) return {};
  const all = text.replace(/(\d),(\d)/g, "$1.$2").replace(/\s+/g, " ");
  // Prefer the nutrition block so words in the ingredient list ("соль, краситель E129") are not read as values.
  const start = all.search(/пищевая ценность|энергетическая ценность|на 100 ?(г|мл)|ozuqaviy qiymat|oziqaviy qiymat|100 ?g uchun|nutrition|per 100 ?(g|ml)/i);
  const t = start > 0 ? all.slice(start) : all;
  // Number must not be an E-number code (E129, Е322).
  const num = "(?<!(?:^|[^a-zа-яёʻ'])[EЕeе][- ]?)(\\d{1,3}(?:\\.\\d{1,3})?)(?!\\d)";
  const grab = (labels) => {
    for (const l of labels) {
      const re = new RegExp(l + "[^0-9]{0,25}?" + num, "i");
      const m = t.match(re);
      if (m) return parseFloat(m[1]);
    }
    return undefined;
  };
  const out = {};
  const sat = grab(["насыщенн[а-я]* жир[а-я]*", "в т\\.? ?ч\\.? насыщенн[а-я]*", "to['ʻ‘’`]?yingan yog['ʻ‘’`]?[a-z]*", "saturat[a-z]*", "of which saturates"]);
  if (sat !== undefined) out.satfat = sat;
  const fat = grab(["(?<!насыщенные )жиры?", "yog['ʻ‘’`]?lar", "yog['ʻ‘’`]i", "\\bfat\\b"]);
  if (fat !== undefined) out.fat = fat;
  const sug = grab(["в т\\.? ?ч\\.? сахар[а-я]*", "сахар[а-я]*", "shakar[a-z]*", "of which sugars", "sugars?"]);
  if (sug !== undefined) out.sugars = sug;
  let salt = grab(["соль", "\\btuz\\b", "\\bsalt\\b"]);
  if (salt === undefined) {
    const na = grab(["натри[йя]", "sodium", "natriy"]);
    if (na !== undefined) salt = Math.round(na * 2.5 * 100) / 100; // EU FIC: salt = sodium x 2.5
  }
  if (salt !== undefined) out.salt = salt;
  return out;
}

// Pick a better alternative from the same group: higher score by at least 10 points.
export function alternatives(product, catalog, scoreFn, n = 2) {
  if (!product || !product.group) return [];
  const base = scoreFn(product).score;
  return catalog
    .filter((p) => p.group === product.group && p.id !== product.id)
    .map((p) => ({ p, r: scoreFn(p) }))
    .filter((x) => x.r.complete) // only suggest products whose score rests on all four values
    .map((x) => ({ p: x.p, s: x.r.score }))
    .filter((x) => x.s >= base + 10)
    .sort((a, b) => b.s - a.s)
    .slice(0, n);
}
