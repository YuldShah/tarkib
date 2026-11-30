import { t } from "./i18n.js?v=11302225";
import { icon } from "./icons.js?v=11302225";
import { scoreProduct, findAdditives, parseNutrition, packShare, personalWarnings, alternatives, THRESHOLDS, WEIGHTS, ADDITIVE_PENALTY, ADDITIVE_CAP, SUGARY_DRINK, NUTRIENTS } from "./score.js?v=11302225";

const view = document.getElementById("view");
const titleEl = document.getElementById("title");
const backBtn = document.getElementById("back");
const markEl = document.getElementById("mark");
const loadbar = document.getElementById("loadbar");
const pill = document.getElementById("tabpill");
const cam = document.getElementById("cam");
const pick = document.getElementById("pick");
const langBtn = document.getElementById("langbtn");
const langMenu = document.getElementById("langmenu");
const fab = document.getElementById("fab");
const LS = { lang: "tarkib.lang", hist: "tarkib.history", prof: "tarkib.profile", draft: "tarkib.draft" };
const state = {
  lang: localStorage.getItem(LS.lang) === "ru" ? "ru" : "uz",
  catalog: [], additives: [], query: "", showAll: false,
  scan: null,      // { url, phase: "reading" | "device" | "notlabel" | "fail" }
  prefill: null,   // input handed to the manual form (photo fix, on-device text)
  inApp: false, route: null, scroll: {},
};
const L = (k, v) => t(state.lang, k, v);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const has = (n) => typeof n === "number" && !Number.isNaN(n);
// Decimal comma in both languages, written out so it does not depend on the device having an Uzbek locale.
const fmt = (n) => has(n) ? String(Math.round(n * 10) / 10).replace(".", ",") : "";
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// Uzbek apostrophes in catalog data: o'/g' take U+02BB, every other ' is the tutuq U+02BC.
const uzq = (s) => state.lang === "uz" ? String(s ?? "").replace(/([oOgG])['‘’`]/g, "$1ʻ").replace(/['’`]/g, "ʼ") : String(s ?? "");

function fmtWhen(ts) {
  const d = new Date(ts), now = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const hm = `${p(d.getHours())}:${p(d.getMinutes())}`;
  const day0 = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day0(now) - day0(d)) / 86400000);
  if (diff === 0) return `${L("hist.today")}, ${hm}`;
  if (diff === 1) return `${L("hist.yesterday")}, ${hm}`;
  const m = L("months").split(",")[d.getMonth()];
  const yr = d.getFullYear() !== now.getFullYear() ? " " + d.getFullYear() : "";
  return state.lang === "ru" ? `${d.getDate()} ${m}${yr}, ${hm}` : `${d.getDate()}-${m}${yr}, ${hm}`;
}

const readJSON = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch (e) { return d; } };
const profile = () => readJSON(LS.prof, {});
const history = () => readJSON(LS.hist, []);

function pname(p) { return uzq((state.lang === "ru" && p.name_ru) ? p.name_ru : (p.name || p.name_ru || L("res.noName"))); }
const complete4 = (n) => !!n && NUTRIENTS.every((k) => has(n[k]));

// --- scoring helpers bound to the additives DB
const ingText = (x) => [x.ingredients || "", x.ingredientsTr || "", ...(x.addCodes || [])].join(", ");
function evaluate(input) {
  const adds = findAdditives(ingText(input), state.additives);
  const caffeine = /кофеин|kofein|caffeine/i.test(ingText(input));
  const res = scoreProduct({ kind: input.kind, nutr: input.nutr || {}, additives: adds });
  const warn = personalWarnings(profile(), res, caffeine ? [...adds, { code: "caffeine", caffeine: true }] : adds, input.kind);
  return { res, adds, warn };
}
const addText = (p) => [p.ingredients || "", ...(p.off_additives || [])].join(", ");
const scoreOf = (p) => scoreProduct({ kind: p.kind, nutr: p.nutr, additives: findAdditives(addText(p), state.additives) });

// --- loading bar: only after ~150ms of waiting
let loadT = null, loadN = 0;
function loading(on) {
  loadN = Math.max(0, loadN + (on ? 1 : -1));
  clearTimeout(loadT);
  if (loadN > 0) loadT = setTimeout(() => { loadbar.hidden = false; }, 150);
  else loadbar.hidden = true;
}

// --- router
const ROOTS = { "": "check", history: "history", me: "me", how: "how" };
function parse() {
  const h = location.hash.replace(/^#/, "") || "/";
  const [, a = "", b] = h.split("/");
  return { a, b, key: a || "home" };
}

function setChrome(r) {
  const root = r.a in ROOTS;
  const titles = { home: "title.home", scan: "title.scan", p: "title.result", r: "title.result", new: "title.new", history: "title.history", me: "title.me", how: "title.how" };
  titleEl.textContent = L(titles[r.key] || "title.home");
  document.title = r.key === "home" ? "Tarkib" : `${titleEl.textContent} · Tarkib`;
  backBtn.hidden = root;
  markEl.hidden = !root;
  const cur = ROOTS[r.a] || "check";
  document.querySelectorAll(".tabbar a").forEach((el) => {
    if (el.dataset.route === cur) el.setAttribute("aria-current", "page"); else el.removeAttribute("aria-current");
  });
  placePill();
}

function placePill() {
  const a = document.querySelector(".tabbar a[aria-current]");
  if (!a) return;
  pill.style.width = a.offsetWidth + "px";
  pill.style.transform = `translateX(${a.offsetLeft}px)`;
}

function render(r) {
  if (r.a === "p" && r.b) return renderProduct(decodeURIComponent(r.b));
  if (r.a === "r" && r.b) return renderSaved(r.b);
  if (r.a === "scan") return renderScan();
  if (r.a === "new") return renderNew();
  if (r.a === "history") return renderHistory();
  if (r.a === "me") return renderMe();
  if (r.a === "how") return renderHow();
  return renderHome();
}

function route(animate = true) {
  const r = parse();
  const prev = state.route;
  if (prev && prev.a in ROOTS) state.scroll[prev.key] = window.scrollY;
  state.route = r;
  const swap = () => {
    setChrome(r);
    render(r);
    window.scrollTo(0, r.a in ROOTS ? (state.scroll[r.key] || 0) : 0);
  };
  if (animate && prev && document.startViewTransition && !reduced()) {
    const de = document.documentElement;
    de.classList.add("vt");
    document.startViewTransition(swap).finished.finally(() => de.classList.remove("vt"));
  } else swap();
}

function applyLang() {
  document.documentElement.lang = state.lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => { el.textContent = L(el.dataset.i18n); });
  langMenu.querySelectorAll("button").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.lang === state.lang)));
  document.getElementById("langcur").textContent = state.lang === "ru" ? "Русский" : "Oʻzbekcha";
  langBtn.setAttribute("aria-label", L("a.lang"));
  fab.setAttribute("aria-label", L("home.shoot"));
  backBtn.setAttribute("aria-label", L("a.back"));
}

backBtn.addEventListener("click", () => {
  if (state.inApp && window.history.length > 1) window.history.back();
  else location.replace("#/");
});

// --- shared bits
function itemRow(p) {
  const r = scoreOf(p);
  return `<li><a class="item" href="#/p/${encodeURIComponent(p.id)}">
    <span class="pill g-${r.grade}">${r.insufficient ? "?" : r.score}</span>
    <span class="name"><b>${esc(pname(p))}</b><span>${esc(p.brand || "")}${p.brand && p.quantity ? " · " : ""}${esc(p.quantity || "")}</span></span></a></li>`;
}
function histRow(x) {
  return `<li><a class="item" href="${x.pid ? "#/p/" + encodeURIComponent(x.pid) : "#/r/" + x.id}">
    <span class="pill g-${x.grade}">${x.score}</span><span class="name"><b>${esc(histName(x))}</b><span>${esc(fmtWhen(x.ts))}</span></span></a></li>`;
}
function histName(x) {
  if (x.pid) { const p = state.catalog.find((c) => c.id === x.pid); if (p) return pname(p); }
  return uzq(x.input && x.input.name ? x.input.name : (x.name || L("res.noName")));
}
const disc = (head, body, cls = "") => `<div class="disc ${cls}"><button type="button" class="disc-h" aria-expanded="false">${head}<span class="chev">${icon("down", 20)}</span></button><div class="disc-b"><div class="disc-in">${body}</div></div></div>`;
view.addEventListener("click", (e) => {
  const h = e.target.closest(".disc-h");
  if (h) h.setAttribute("aria-expanded", String(h.getAttribute("aria-expanded") !== "true"));
});

function openCamera(kind = "cam") { (kind === "pick" ? pick : cam).click(); }

// --- home
function renderHome() {
  view.innerHTML = `
  <div class="home">
    <button type="button" class="scancard" id="shoot">
      <span class="vf" aria-hidden="true"><i></i><i></i><i></i><i></i><span class="shutter">${icon("camera", 30)}</span></span>
      <span class="scancard-t">${esc(L("home.shoot"))}</span>
      <span class="scancard-s">${esc(L("home.sub"))}</span>
    </button>
    <div class="two">
      <button class="btn" id="gal">${icon("image", 20)}<span>${esc(L("home.gallery"))}</span></button>
      <a class="btn" href="#/new" id="man">${icon("pencil", 20)}<span>${esc(L("home.manual"))}</span></a>
    </div>
    <p class="hint">${esc(L("home.privacy"))}</p>
    <div class="search">${icon("search", 20)}
      <label class="sr" for="q">${esc(L("cat.search"))}</label>
      <input id="q" type="search" autocomplete="off" enterkeyhint="search" placeholder="${esc(L("cat.search"))}" value="${esc(state.query)}">
    </div>
    <div id="qres"></div>
  </div>`;
  view.querySelector("#shoot").addEventListener("click", () => openCamera("cam"));
  view.querySelector("#gal").addEventListener("click", () => openCamera("pick"));
  view.querySelector("#man").addEventListener("click", () => { state.prefill = null; });
  const q = view.querySelector("#q");
  q.addEventListener("input", () => { state.query = q.value; drawResults(); });
  drawResults();
}

function drawResults() {
  const box = view.querySelector("#qres");
  if (!box) return;
  const s = state.query.trim().toLowerCase();
  if (s) {
    const res = state.catalog.filter((p) => [p.name, p.name_ru, uzq(p.name), p.brand, p.code, p.group_label, p.group_label_ru].join(" ").toLowerCase().includes(s));
    let html = res.length ? `<ul class="list card-list">${res.slice(0, 60).map(itemRow).join("")}</ul>` : `<p class="empty-line">${esc(L("cat.none"))}</p>`;
    if (/^\d{8,14}$/.test(s) && !res.length) html += `<button class="btn wide" id="offbtn">${esc(L("cat.off"))}</button><p id="offmsg" class="small muted offmsg"></p>`;
    box.innerHTML = html;
    const ob = box.querySelector("#offbtn");
    if (ob) ob.addEventListener("click", () => lookupOFF(s, box));
    return;
  }
  const h = history().slice(0, 3);
  const n = state.catalog.length;
  const list = state.showAll ? state.catalog : state.catalog.slice(0, 8);
  box.innerHTML = `
    ${h.length ? `<section class="sec"><div class="sec-h"><h2>${esc(L("home.recent"))}</h2></div><ul class="list card-list">${h.map(histRow).join("")}</ul></section>` : ""}
    <section class="sec"><div class="sec-h"><h2>${esc(L("home.catalog"))}</h2><span class="small faint">${esc(L("home.catCount", { n }))}</span></div>
      <ul class="list card-list">${list.map(itemRow).join("")}</ul>
      ${!state.showAll && n > 8 ? `<button class="btn wide" id="more">${esc(L("cat.showAll", { n }))}</button>` : ""}
    </section>`;
  const more = box.querySelector("#more");
  if (more) more.addEventListener("click", () => { state.showAll = true; drawResults(); });
}

async function lookupOFF(code, box) {
  const msg = box.querySelector("#offmsg");
  msg.textContent = L("cat.offLoading");
  loading(true);
  try {
    const r = await fetch(`https://world.openfoodfacts.org/api/v2/product/${code}?fields=code,product_name,product_name_ru,brands,nutriments,ingredients_text,ingredients_text_ru,ingredients_text_uz,quantity,product_quantity,categories_tags`);
    const j = await r.json();
    const p = j.product;
    if (!p || !p.nutriments) { msg.textContent = L("cat.offNone"); return; }
    const n = p.nutriments;
    const kind = (p.categories_tags || []).some((c) => /beverage|drink|напит/.test(c)) ? "drink" : "food";
    const num = (k) => (typeof n[k + "_100g"] === "number" ? n[k + "_100g"] : undefined);
    showCustom({
      name: p.product_name || p.product_name_ru || "", brand: p.brands || undefined, kind, packG: parseFloat(p.product_quantity) || undefined,
      ingredients: p.ingredients_text_uz || p.ingredients_text_ru || p.ingredients_text || "",
      nutr: { sugars: num("sugars"), salt: num("salt"), satfat: num("saturated-fat"), fat: num("fat") },
      source: { label: "Open Food Facts", url: `https://world.openfoodfacts.org/product/${code}` }, code, off: true,
    });
  } catch (e) { msg.textContent = L("cat.offErr"); } finally { loading(false); }
}

// --- photo flow
function onFile(e) {
  const f = e.target.files && e.target.files[0];
  e.target.value = "";
  if (f) startScan(f);
}
cam.addEventListener("change", onFile);
pick.addEventListener("change", onFile);

let scanSeq = 0;
async function startScan(file) {
  const seq = ++scanSeq;
  if (state.scan && state.scan.url) URL.revokeObjectURL(state.scan.url);
  state.scan = { url: URL.createObjectURL(file), phase: "reading" };
  if (location.hash === "#/scan") route(false); else location.hash = "#/scan";
  const live = () => seq === scanSeq && location.hash === "#/scan";
  const setPhase = (ph) => { state.scan.phase = ph; if (live()) renderScan(); };
  loading(true);
  try {
    // 1. A barcode we know, with all four values, beats reading the pack.
    try {
      if ("BarcodeDetector" in window) {
        const bmp = await createImageBitmap(file);
        const codes = await new window.BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a", "upc_e"] }).detect(bmp);
        const p = codes[0] && state.catalog.find((x) => x.code === codes[0].rawValue);
        if (p && complete4(p.nutr)) { if (live()) location.replace("#/p/" + encodeURIComponent(p.id)); return; }
      }
    } catch (e) { /* not supported */ }
    // 2-3. Downscale and send to the reader.
    let j = null;
    const blob = await downscale(file);
    if (blob) {
      try {
        const r = await fetch(`api/read-label?lang=${state.lang}`, { method: "POST", headers: { "Content-Type": blob.type && blob.type.startsWith("image/") ? blob.type : "image/jpeg" }, body: blob });
        if (r.status === 200) j = await r.json();
      } catch (e) { j = null; }
    }
    if (j && j.ok) {
      const input = fromReader(j);
      const id = saveCustom(input);
      if (live()) location.replace("#/r/" + id);
      return;
    }
    if (j && j.ok === false && j.error === "not_label") { setPhase("notlabel"); return; }
    // 5. Reader unavailable: on-device text recognition.
    setPhase("device");
    const text = await deviceOCR(file);
    if (!text) { setPhase("fail"); return; }
    state.prefill = { name: "", ingredients: text, kind: /100\s?(ml|мл)/i.test(text) ? "drink" : "food", nutr: parseNutrition(text), source: { key: "src.ocr" }, note: "busy" };
    if (live()) location.replace("#/new");
  } finally { loading(false); }
}

async function downscale(file) {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((res) => c.toBlob(res, "image/jpeg", 0.85));
    if (blob) return blob;
  } catch (e) { /* fall through */ }
  return file.size < 3 * 1024 * 1024 ? file : null;
}

function fromReader(j) {
  const nutr = {};
  for (const k of NUTRIENTS) if (j.nutr && has(j.nutr[k])) nutr[k] = j.nutr[k];
  const extra = {};
  for (const k of ["carbs", "protein", "kcal"]) if (j.extra && has(j.extra[k])) extra[k] = j.extra[k];
  return {
    name: j.name || "", brand: j.brand || undefined, kind: j.kind === "drink" ? "drink" : "food",
    nutr, extra, packG: has(j.packG) ? j.packG : undefined,
    ingredients: j.ingredients || "", ingredientsTr: j.ingredientsTr || "", ingredientsLang: j.ingredientsLang || "",
    code: j.barcode || undefined, converted: Array.isArray(j.converted) ? j.converted : [], unreadable: j.unreadable || null,
    photo: true, source: { key: "src.photo" },
  };
}

let tessLoading = null;
function loadTesseract() {
  if (window.Tesseract) return Promise.resolve(window.Tesseract);
  if (!tessLoading) tessLoading = new Promise((res, rej) => {
    const s = document.createElement("script");
    s.src = "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js";
    s.onload = () => res(window.Tesseract); s.onerror = () => { tessLoading = null; rej(new Error("load")); };
    document.head.appendChild(s);
  });
  return tessLoading;
}
async function deviceOCR(file) {
  try {
    const T = await loadTesseract();
    const { data } = await T.recognize(file, "uzb+rus+eng");
    const text = (data.text || "").trim();
    return text.length >= 8 ? text : null;
  } catch (e) { return null; }
}

function renderScan() {
  const s = state.scan;
  if (!s) { location.replace("#/"); return; }
  const status = { reading: L("scan.reading"), device: L("scan.device") }[s.phase];
  const bad = s.phase === "notlabel" || s.phase === "fail";
  view.innerHTML = `<div class="scan">
    <img class="shot" src="${s.url}" alt="">
    ${status ? `<p class="status">${esc(status)}</p>` : ""}
    ${bad ? `<p class="note">${esc(L(s.phase === "notlabel" ? "scan.notLabel" : "scan.fail"))}</p>
      <button class="btn primary big" id="again">${icon("camera", 24)}<span>${esc(L("scan.retake"))}</span></button>
      <a class="btn wide" href="#/new" id="man">${icon("pencil", 20)}<span>${esc(L("home.manual"))}</span></a>` : ""}
  </div>`;
  const ag = view.querySelector("#again");
  if (ag) ag.addEventListener("click", () => openCamera("cam"));
  const mn = view.querySelector("#man");
  if (mn) mn.addEventListener("click", () => { state.prefill = null; });
}

// --- results
function saveHistory(entry) {
  const h = history().filter((x) => !(entry.pid && x.pid === entry.pid));
  h.unshift(entry);
  localStorage.setItem(LS.hist, JSON.stringify(h.slice(0, 50)));
}
function saveCustom(input) {
  const { res } = evaluate(input);
  const id = Date.now().toString(36);
  saveHistory({ id, ts: Date.now(), name: input.name || "", score: res.insufficient ? "?" : res.score, grade: res.grade, input });
  return id;
}
function showCustom(input) { location.hash = "#/r/" + saveCustom(input); }

function renderSaved(id) {
  const x = history().find((h) => h.id === id);
  if (!x || !x.input) { location.replace("#/"); return; }
  renderResult({ ...x.input }, null, id);
}

function renderProduct(pid) {
  const p = state.catalog.find((x) => x.id === pid);
  if (!p) { location.replace("#/"); return; }
  const input = { name: pname(p), brand: p.brand, kind: p.kind, nutr: p.nutr, ingredients: p.ingredients, addCodes: p.off_additives, packG: p.packG, quantity: p.quantity, source: { label: "Open Food Facts", url: p.source }, code: p.code };
  const { res } = evaluate(input);
  saveHistory({ id: "p" + p.id, pid: p.id, ts: Date.now(), name: p.name, score: res.insufficient ? "?" : res.score, grade: res.grade });
  renderResult(input, p);
}

function reasonText(r) {
  if (r.type === "nutrient") return L("r." + r.band, { n: L("n." + r.nutrient), v: fmt(r.value), lim: fmt(r.limit) });
  if (r.type === "sdil") return L("r.sdil", { v: fmt(r.value), lim: fmt(r.limit) });
  const a = r.additive;
  return `${a.code}: ${state.lang === "ru" ? a.ru : uzq(a.uz)}. ${L("lvl." + a.level)}.`;
}

function srcLabel(input) {
  const s = input.source || {};
  if (s.key) return L(s.key);
  return s.label || L("src.manual");
}

function renderResult(input, product, savedId) {
  const { res, adds, warn } = evaluate(input);
  const per = input.kind === "drink" ? L("res.nutrDrink") : L("res.nutr");
  const top = res.reasons.filter((r) => r.penalty > 0).slice(0, 3);
  const goods = res.reasons.filter((r) => r.type === "nutrient" && r.band === "low");
  const share = packShare(input.nutr || {}, input.packG);
  const alts = product ? alternatives(product, state.catalog, scoreOf, 2) : [];
  const sameGroup = product ? state.catalog.some((x) => x.group === product.group && x.id !== product.id) : false;
  const nutr = input.nutr || {};
  const g = " " + L("u.g");
  const unitPack = input.kind === "drink" ? " " + L("u.ml") : g;
  const wText = (w) => {
    if (w.key === "sugar" || w.key === "salt") return L("w." + w.key, { b: L("b." + w.band) });
    if (w.key === "child" || w.key === "animal") return L("w." + w.key, { codes: w.codes.join(", ") });
    return L("w." + w.key);
  };
  // missing values: named for photo and manual results, the old message for catalog/OFF data
  const custom = !product && !input.off;
  const missing = NUTRIENTS.filter((k) => !has(nutr[k]));
  let missNote = "";
  if (missing.length) {
    const list = missing.map((k) => L("n." + k).toLowerCase()).join(", ");
    missNote = custom ? L(missing.length >= 2 ? "res.missMany" : "res.missOne", { list }) : L(res.insufficient ? "res.insufficient" : "res.incomplete", { n: res.missing });
  }
  const conv = (input.converted || []).map((c) => c === "serving" ? L("res.convServing") : c === "sodium" ? L("res.convSodium") : "").filter(Boolean);
  const extra = input.extra || {};
  const extraRows = [["carbs", g], ["protein", g], ["kcal", " " + L("u.kcal")]].filter(([k]) => has(extra[k]))
    .map(([k, u]) => `<tr class="plain"><td>${esc(L("n." + k))}</td><td></td><td class="num">${fmt(extra[k])}${u}</td></tr>`).join("");

  const addRows = adds.length ? adds.map((a) => {
    const lvl = a.level || "unknown";
    const name = a.uz ? (state.lang === "ru" ? a.ru : uzq(a.uz)) : "";
    const head = `<span class="dot d-${lvl}"></span><span class="disc-t"><b>${esc(a.code)}</b>${name ? " · " + esc(name) : ""}<span class="small muted">${esc(lvl === "unknown" ? L("res.unknownAdd") : L("lvl." + lvl))}</span></span>`;
    const body = a.note_uz ? `<p class="small">${esc(state.lang === "ru" ? a.note_ru : uzq(a.note_uz))}</p><p class="src">${esc(L("src.label"))}: <a href="${esc(a.source)}" target="_blank" rel="noopener">${esc(new URL(a.source).hostname)}</a>${a.source2 ? `, <a href="${esc(a.source2)}" target="_blank" rel="noopener">${esc(new URL(a.source2).hostname)}</a>` : ""}</p>` : "";
    return body ? disc(head, body, "add") : `<div class="disc add static"><div class="disc-h">${head}</div></div>`;
  }).join("") : `<p class="muted small">${esc(L(ingText(input).replace(/[,\s]/g, "") ? "res.addNone" : "res.addNoIng"))}</p>`;

  const ing = (input.ingredients || "").trim(), tr = (input.ingredientsTr || "").trim();
  let ingBlock = "";
  if (tr && tr !== ing) {
    ingBlock = `<div class="card"><h3>${esc(L("res.ingTr"))}</h3><p class="small ingtext">${esc(tr)}</p><p class="small faint">${esc(L("res.trBy"))}</p>
      ${ing ? disc(`<b>${esc(L("res.orig"))}</b>`, `<p class="small muted ingtext">${esc(ing)}</p>`, "orig") : ""}</div>`;
  } else if (ing) {
    ingBlock = `<div class="card">${disc(`<b>${esc(L("res.ing"))}</b>`, `<p class="small muted ingtext">${esc(ing)}</p>`, "orig first")}</div>`;
  }

  const name = input.name ? uzq(input.name) : L("res.noName");
  view.innerHTML = `
  <div class="result">
    <div class="result-head">
      <div class="score g-${res.grade}" role="img" aria-label="${res.insufficient ? "?" : res.score} / 100"><b>${res.insufficient ? "?" : res.score}</b>${res.insufficient ? "" : `<span>${esc(L("res.of"))}</span>`}</div>
      <div><h2 class="pname">${esc(name)}</h2>
        <p class="muted">${input.brand ? esc(input.brand) + " · " : ""}<span class="verdict" style="color:var(--${res.grade === "unknown" ? "none" : res.grade})">${esc(L("g." + res.grade))}</span></p></div>
    </div>
    ${input.photo ? `<div class="note info photo-note"><p>${esc(L("res.photoNote"))}</p><button class="btn" id="fix">${icon("pencil", 20)}<span>${esc(L("res.fix"))}</span></button></div>` : ""}
    ${input.unreadable ? `<p class="note">${esc(input.unreadable)}</p>` : ""}
    ${missNote ? `<p class="note">${esc(missNote)}</p>` : ""}
    ${product && res.insufficient ? `<button class="btn primary big" id="snap">${icon("camera", 24)}<span>${esc(L("home.shoot"))}</span></button>` : ""}
    ${top.length || goods.length ? `<h2 class="sub">${esc(L(res.insufficient ? "res.known" : "res.why"))}</h2>
    <ul class="reasons">
      ${top.map((r) => `<li><span class="dot d-${r.type === "nutrient" ? r.band : r.type === "sdil" ? "high" : r.level}"></span><span>${esc(reasonText(r))}</span></li>`).join("")}
      ${goods.slice(0, top.length ? 2 : 4).map((r) => `<li><span class="dot d-low"></span><span>${esc(reasonText(r))}</span></li>`).join("")}
    </ul>` : ""}
    ${share && share.saltWho !== undefined ? `<p class="small muted packline">${esc(share.sugarsRi !== undefined ? L("res.pack", { g: Math.round(input.packG) + unitPack, salt: Math.round(share.saltWho * 100), sugar: Math.round(share.sugarsRi * 100) }) : L("res.packSalt", { g: Math.round(input.packG) + unitPack, salt: Math.round(share.saltWho * 100) }))}</p>` : ""}
    ${warn.length ? `<h2 class="sub">${esc(L("res.me"))}</h2><div class="stack">${warn.map((w) => `<p class="note ${["child", "pku"].includes(w.key) ? "warn" : ""}">${esc(wText(w))}</p>`).join("")}</div>` : ""}
    ${product && sameGroup && !res.insufficient ? `<h2 class="sub">${esc(L("res.alt"))}</h2>${alts.length ? `<ul class="list card-list">${alts.map(({ p }) => itemRow(p)).join("")}</ul>` : `<p class="muted small">${esc(L("res.altNone"))}</p>`}` : ""}
    <div class="stack blocks">
      <div class="card">
        <table class="nt"><thead><tr><th>${esc(per)}</th><th></th><th class="num"></th></tr></thead><tbody>
        ${NUTRIENTS.map((k) => `<tr><td>${esc(L("n." + k))}</td><td><span class="band b-${res.bands[k]}">${esc(L("b." + res.bands[k]))}</span></td><td class="num">${has(nutr[k]) ? fmt(nutr[k]) + g : ""}</td></tr>`).join("")}
        ${extraRows}
        </tbody></table>
        ${conv.map((c) => `<p class="small faint conv">${esc(c)}</p>`).join("")}
      </div>
      <div class="card"><h3>${esc(L("res.add"))}</h3>${addRows}</div>
      ${ingBlock}
      <p class="src">${esc(L("res.src"))}: ${input.source && input.source.url ? `<a href="${esc(input.source.url)}" target="_blank" rel="noopener">${esc(srcLabel(input))}</a>` : esc(srcLabel(input))}${input.code ? " · " + esc(input.code) : ""}</p>
      <p class="src">${esc(L("res.disclaimer"))} <a href="#/how">${esc(L("res.howScore"))}</a></p>
    </div>
  </div>`;
  const snap = view.querySelector("#snap");
  if (snap) snap.addEventListener("click", () => openCamera("cam"));
  const fix = view.querySelector("#fix");
  if (fix) fix.addEventListener("click", () => { state.prefill = { ...input, fromPhoto: true }; location.hash = "#/new"; });
}

// --- manual entry
function renderNew() {
  const pre = state.prefill;
  const d = pre || readJSON(LS.draft, null) || { kind: "food", nutr: {} };
  d.nutr = d.nutr || {};
  view.innerHTML = `
  <div class="form stack">
    ${pre && pre.note === "busy" ? `<p class="note info">${esc(L("scan.busy"))}</p>` : ""}
    <div>
      <label class="field" for="nm">${esc(L("paste.name"))}</label>
      <input id="nm" type="text" value="${esc(d.name || "")}">
    </div>
    <div>
      <label class="field" for="ing">${esc(L("paste.ing"))}</label>
      <textarea id="ing" placeholder="${esc(L("paste.ingPh"))}">${esc(d.ingredients || "")}</textarea>
    </div>
    <div>
      <div class="numhead">
        <span class="field">${esc(d.kind === "drink" ? L("paste.numsDrink") : L("paste.nums"))}</span>
        <span class="seg" role="group"><button type="button" data-kind="food" aria-pressed="${d.kind !== "drink"}">${esc(L("paste.kindFood"))}</button><button type="button" data-kind="drink" aria-pressed="${d.kind === "drink"}">${esc(L("paste.kindDrink"))}</button></span>
      </div>
      <div class="nums">
        ${NUTRIENTS.map((k) => `<div><label class="field" for="n-${k}">${esc(L("n." + k))} <span class="unit">${esc(L("u.g"))}</span></label>
          <input id="n-${k}" type="number" inputmode="decimal" step="0.01" min="0" max="100" value="${has(d.nutr[k]) ? d.nutr[k] : ""}"></div>`).join("")}
      </div>
      <p class="small faint hintline">${esc(L("paste.blankHint"))}</p>
    </div>
    <div>
      <label class="field" for="pk">${esc(L("paste.pack"))}</label>
      <input id="pk" type="number" inputmode="decimal" min="0" value="${has(d.packG) ? d.packG : ""}">
    </div>
    <div class="actions">
      <button class="btn primary" id="go">${esc(L("paste.go"))}</button>
      ${pre ? "" : `<button class="btn wide" id="ex">${esc(L("paste.example"))}</button>`}
    </div>
  </div>`;
  const read = () => {
    const v = (id) => { const x = view.querySelector(id).value.trim(); return x === "" ? undefined : parseFloat(x.replace(",", ".")); };
    const ingredients = view.querySelector("#ing").value;
    const out = {
      name: view.querySelector("#nm").value.trim(), ingredients, kind: d.kind,
      nutr: { sugars: v("#n-sugars"), salt: v("#n-salt"), satfat: v("#n-satfat"), fat: v("#n-fat") }, packG: v("#pk"),
    };
    if (pre) {
      if (pre.extra) out.extra = pre.extra;
      if (pre.code) out.code = pre.code;
      if (pre.brand) out.brand = pre.brand;
      if (pre.ingredientsTr && ingredients === pre.ingredients) out.ingredientsTr = pre.ingredientsTr;
      out.source = pre.fromPhoto || pre.photo ? { key: "src.photoEdited" } : pre.source;
    }
    return out;
  };
  view.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => {
    const cur = read(); cur.kind = b.dataset.kind;
    if (pre) state.prefill = { ...pre, ...cur, note: pre.note }; else localStorage.setItem(LS.draft, JSON.stringify(cur));
    renderNew();
  }));
  view.querySelector("#go").addEventListener("click", () => {
    const inp = read();
    if (!pre) localStorage.setItem(LS.draft, JSON.stringify(inp));
    state.prefill = null;
    location.replace("#/r/" + saveCustom(inp));
  });
  const ex = view.querySelector("#ex");
  if (ex) ex.addEventListener("click", () => {
    const p = state.catalog.find((x) => x.example) || state.catalog[0];
    if (!p) return;
    localStorage.setItem(LS.draft, JSON.stringify({ name: pname(p), ingredients: p.ingredients, kind: p.kind, nutr: { ...p.nutr }, packG: p.packG }));
    renderNew();
  });
}

// --- history / me / how
function renderHistory() {
  const h = history();
  view.innerHTML = h.length ? `<ul class="list card-list">${h.map(histRow).join("")}</ul>
    <button class="btn wide" id="clr">${esc(L("hist.clear"))}</button>`
    : `<div class="emptystate"><p>${esc(L("hist.empty"))}</p><button class="btn primary big" id="shoot">${icon("camera", 24)}<span>${esc(L("home.shoot"))}</span></button></div>`;
  const c = view.querySelector("#clr");
  if (c) c.addEventListener("click", async () => {
    const ok = await sheet({ title: L("sheet.title"), text: L("sheet.text"), cancel: L("sheet.cancel"), ok: L("sheet.ok") });
    if (ok) { localStorage.removeItem(LS.hist); renderHistory(); }
  });
  const s = view.querySelector("#shoot");
  if (s) s.addEventListener("click", () => openCamera("cam"));
}

function renderMe() {
  const p = profile();
  const items = ["sugar", "salt", "child", "animal"];
  view.innerHTML = `<p class="lead">${esc(L("me.lead"))}</p>
    <div class="card">${items.map((k) => `<label class="toggle"><input type="checkbox" role="switch" data-k="${k}" ${p[k] ? "checked" : ""}><span><b>${esc(L("me." + k))}</b><span class="small muted">${esc(L("me." + k + "Sub"))}</span></span></label>`).join("")}</div>`;
  view.querySelectorAll("input[data-k]").forEach((i) => i.addEventListener("change", () => { const q = profile(); q[i.dataset.k] = i.checked; localStorage.setItem(LS.prof, JSON.stringify(q)); }));
}

function renderHow() {
  const f = THRESHOLDS.food, d = THRESHOLDS.drink;
  const pair = (a, b) => `<span class="pair"><b>${a}</b><i>${b}</i></span>`;
  const row = (k) => `<tr><td>${esc(L("n." + k))}</td><td class="num">${pair("≤ " + fmt(f[k][0]), "≤ " + fmt(d[k][0]))}</td><td class="num">${pair("&gt; " + fmt(f[k][1]), "&gt; " + fmt(d[k][1]))}</td><td class="num">${pair("−" + WEIGHTS[k].medium, "−" + WEIGHTS[k].high)}</td></tr>`;
  const sources = [
    ["UK DH / FSA, Front of pack nutrition labelling guidance (2016)", "https://www.gov.uk/government/publications/front-of-pack-nutrition-labelling-guidance"],
    ["HMRC, Soft Drinks Industry Levy: 5 g and 8 g sugar per 100 ml bands", "https://www.gov.uk/guidance/check-if-your-drink-is-liable-for-the-soft-drinks-industry-levy"],
    ["WHO, Salt reduction fact sheet", "https://www.who.int/news-room/fact-sheets/detail/salt-reduction"],
    ["EU Regulation 1333/2008 on food additives (Annex V)", "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32008R1333"],
    ["EU Regulation 1169/2011 on food information (reference intakes, allergens)", "https://eur-lex.europa.eu/legal-content/EN/TXT/?uri=CELEX:32011R1169"],
    ["EU food additives database", "https://food.ec.europa.eu/safety/food-improvement-agents/additives/database_en"],
    ["EFSA: titanium dioxide (E171) no longer considered safe (2021)", "https://www.efsa.europa.eu/en/news/titanium-dioxide-e171-no-longer-considered-safe-when-used-food-additive"],
    ["EFSA: nitrites and nitrates (2017)", "https://www.efsa.europa.eu/en/press/news/170615"],
    ["EFSA: glutamates (2017)", "https://www.efsa.europa.eu/en/press/news/170712"],
    ["EFSA: phosphates re-evaluated (2019)", "https://www.efsa.europa.eu/en/news/phosphates-food-additives-safety-re-evaluated"],
    ["WHO/IARC/JECFA: aspartame (2023)", "https://www.who.int/news/item/14-07-2023-aspartame-hazard-and-risk-assessment-results-released"],
    ["WHO: non-sugar sweeteners guideline (2023)", "https://www.who.int/news/item/15-05-2023-who-advises-not-to-use-non-sugar-sweeteners-for-weight-control-in-newly-released-guideline"],
    ["Open Food Facts (product data, ODbL)", "https://world.openfoodfacts.org/data"],
    ["LLM (label reading)"],
    ["Tesseract.js (fallback, on-device)", "https://github.com/naptha/tesseract.js"],
  ];
  view.innerHTML = `<div class="how">
    <p class="lead">${esc(L("how.lead"))}</p>
    <p class="note info">${esc(L("how.model"))}</p>
    <h2 class="sub">${esc(L("how.step1"))}</h2><p>${esc(L("how.step1p"))}</p>
    <div class="card"><table class="nt how"><thead><tr><th>${esc(L("how.colN"))}</th><th class="num">${esc(L("how.colLow"))}, ${esc(L("u.g"))}</th><th class="num">${esc(L("how.colHigh"))}, ${esc(L("u.g"))}</th><th class="num">${esc(L("how.colPenShort"))}</th></tr></thead>
    <tbody>${NUTRIENTS.map(row).join("")}</tbody></table>
    <p class="small faint tnote">${esc(L("how.tableNote"))}</p></div>
    <h2 class="sub">${esc(L("how.step2"))}</h2><p>${esc(L("how.step2p"))}</p>
    <p class="small muted">${esc(L("how.sdil", { lo: SUGARY_DRINK.lower, hi: SUGARY_DRINK.higher, plo: SUGARY_DRINK.penalty.lower, phi: SUGARY_DRINK.penalty.higher }))}</p>
    <p class="small muted">${esc(L("how.insuf"))}</p>
    <p class="small muted">${esc(L("how.adds"))}: ${esc(L("lvl.avoid"))} −${ADDITIVE_PENALTY.avoid}, ${esc(L("lvl.caution"))} −${ADDITIVE_PENALTY.caution}, ${esc(L("lvl.note"))} −${ADDITIVE_PENALTY.note}; ${esc(L("how.max"))} −${ADDITIVE_CAP}. 75–100 ${esc(L("g.good"))}, 50–74 ${esc(L("g.fair"))}, 25–49 ${esc(L("g.poor"))}, 0–24 ${esc(L("g.bad"))}.</p>
    <h2 class="sub">${esc(L("how.step3"))}</h2><p>${esc(L("how.step3p"))}</p>
    <h2 class="sub">${esc(L("how.step4"))}</h2><p>${esc(L("how.step4p"))}</p>
    <h2 class="sub">${esc(L("how.step5"))}</h2><p>${esc(L("how.step5p"))}</p>
    <h2 class="sub">${esc(L("how.limits"))}</h2><ul class="bul"><li>${esc(L("how.l1"))}</li><li>${esc(L("how.l2"))}</li><li>${esc(L("how.l3"))}</li><li>${esc(L("how.l4"))}</li></ul>
    <h2 class="sub">${esc(L("how.src"))}</h2>
    <ul class="list card-list srcs">${sources.map(([n, u]) => u
      ? `<li><span class="name"><a href="${u}" target="_blank" rel="noopener">${esc(n)}</a><span class="src">${esc(new URL(u).hostname)}</span></span></li>`
      : `<li><span class="name">${esc(n)}</span></li>`).join("")}</ul>
    <p class="small faint footnote">${esc(L("foot.note"))}</p>
  </div>`;
}

// --- bottom sheet: one function, resolves true on confirm
function sheet({ title, text, cancel, ok }) {
  return new Promise((resolve) => {
    const root = document.getElementById("sheets");
    root.innerHTML = `<div class="scrim"></div>
      <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="sh-t">
        <div class="grabber"></div>
        <h2 id="sh-t">${esc(title)}</h2>
        <p class="muted">${esc(text)}</p>
        <div class="sheet-act"><button class="btn" data-a="0">${esc(cancel)}</button><button class="btn danger" data-a="1">${esc(ok)}</button></div>
      </div>`;
    const scrim = root.querySelector(".scrim"), sh = root.querySelector(".sheet");
    const prevFocus = document.activeElement;
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add("open")));
    let done = false;
    const close = (v) => {
      if (done) return; done = true;
      document.removeEventListener("keydown", onKey);
      sh.style.transform = "";
      root.classList.remove("open"); root.classList.add("closing");
      const fin = () => { root.classList.remove("closing"); root.innerHTML = ""; if (prevFocus && prevFocus.focus) prevFocus.focus(); resolve(v); };
      reduced() ? fin() : setTimeout(fin, 150);
    };
    const onKey = (e) => { if (e.key === "Escape") close(false); };
    document.addEventListener("keydown", onKey);
    scrim.addEventListener("click", () => close(false));
    sh.querySelectorAll("[data-a]").forEach((b) => b.addEventListener("click", () => close(b.dataset.a === "1")));
    // swipe down to close
    let y0 = null, dy = 0, t0 = 0;
    sh.addEventListener("pointerdown", (e) => { if (e.target.closest("button")) return; y0 = e.clientY; dy = 0; t0 = performance.now(); sh.classList.add("drag"); sh.setPointerCapture(e.pointerId); });
    sh.addEventListener("pointermove", (e) => { if (y0 === null) return; dy = Math.max(0, e.clientY - y0); sh.style.transform = `translateY(${dy}px)`; });
    const end = () => {
      if (y0 === null) return;
      y0 = null; sh.classList.remove("drag");
      const v = dy / Math.max(1, performance.now() - t0);
      if (dy > 80 || v > 0.6) close(false); else sh.style.transform = "";
    };
    sh.addEventListener("pointerup", end); sh.addEventListener("pointercancel", end);
    setTimeout(() => { const b = sh.querySelector('[data-a="0"]'); if (b) b.focus({ preventScroll: true }); }, 50);
  });
}

// --- boot
document.querySelectorAll(".tabbar a [data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon, 22); });
fab.querySelector("[data-icon]").innerHTML = icon("camera", 26);
document.querySelectorAll(".langsel [data-icon]").forEach((el) => { el.innerHTML = icon(el.dataset.icon, el.dataset.icon === "globe" ? 18 : 16); });
backBtn.innerHTML = icon("back", 22);
fab.addEventListener("click", () => openCamera("cam"));

// language: a small menu under its button, not a native select
function langOpen(on) {
  if (on === !langMenu.hidden) return;
  langBtn.setAttribute("aria-expanded", String(on));
  if (on) {
    langMenu.hidden = false;
    requestAnimationFrame(() => langMenu.classList.add("open"));
    const cur = langMenu.querySelector('[aria-checked="true"]'); if (cur) cur.focus({ preventScroll: true });
  } else {
    langMenu.classList.remove("open");
    setTimeout(() => { if (langBtn.getAttribute("aria-expanded") === "false") langMenu.hidden = true; }, reduced() ? 0 : 130);
  }
}
langBtn.addEventListener("click", () => langOpen(langMenu.hidden));
document.addEventListener("pointerdown", (e) => { if (!langMenu.hidden && !e.target.closest(".langsel")) langOpen(false); });
document.addEventListener("keydown", (e) => {
  if (langMenu.hidden) return;
  if (e.key === "Escape") { langOpen(false); langBtn.focus(); }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); const bs = [...langMenu.querySelectorAll("button")]; bs[(bs.indexOf(document.activeElement) + (e.key === "ArrowDown" ? 1 : bs.length - 1)) % bs.length].focus(); }
});
langMenu.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => {
  langOpen(false);
  if (state.lang === b.dataset.lang) return;
  state.lang = b.dataset.lang; localStorage.setItem(LS.lang, state.lang); applyLang();
  setChrome(state.route || parse()); render(state.route || parse());
}));
if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
window.addEventListener("hashchange", () => { state.inApp = true; route(true); });
window.addEventListener("resize", placePill);
applyLang();
setChrome(parse());
requestAnimationFrame(() => document.body.classList.add("ready"));
loading(true);
async function loadData() {
  const [c, a] = await Promise.all([fetch("data/products.json?v=11302225").then((r) => r.json()), fetch("data/additives.json?v=11302225").then((r) => r.json())]);
  state.catalog = c; state.additives = a;
}
loadData().then(() => route(false)).catch(() => { view.innerHTML = `<p class="note warn">${state.lang === "ru" ? "Не удалось загрузить данные. Обновите страницу." : "Maʼlumotlarni yuklab boʻlmadi. Sahifani yangilang."}</p>`; }).finally(() => loading(false));
if (document.fonts && document.fonts.ready) document.fonts.ready.then(placePill);

// Keep the tab bar inside what is actually visible: a browser with its address bar at the bottom, pinch zoom,
// or an open keyboard can make the visible area shorter than the layout the bar is fixed to.
const vv = window.visualViewport;
function fitBars() {
  const gap = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  const typing = /^(INPUT|TEXTAREA)$/.test((document.activeElement || {}).tagName || "") && document.activeElement.type !== "file";
  const de = document.documentElement;
  de.classList.toggle("kb", typing || gap > 120);   // keyboard up: the bar steps aside
  de.style.setProperty("--vvb", (gap > 120 ? 0 : gap) + "px");
}
if (vv) { vv.addEventListener("resize", fitBars); vv.addEventListener("scroll", fitBars); }
window.addEventListener("resize", fitBars);
document.addEventListener("focusin", fitBars);
document.addEventListener("focusout", () => setTimeout(fitBars, 60));
fitBars();

if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
