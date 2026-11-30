import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { band, extractENumbers, findAdditives, scoreProduct, parseNutrition, packShare, alternatives } from "../app/js/score.js";

const additives = JSON.parse(readFileSync(new URL("../app/data/additives.json", import.meta.url)));

test("FSA food bands match Table 2", () => {
  assert.equal(band("food", "sugars", 5), "low");
  assert.equal(band("food", "sugars", 5.1), "medium");
  assert.equal(band("food", "sugars", 22.5), "medium");
  assert.equal(band("food", "sugars", 22.6), "high");
  assert.equal(band("food", "salt", 0.3), "low");
  assert.equal(band("food", "salt", 1.51), "high");
  assert.equal(band("food", "satfat", 5), "medium");
  assert.equal(band("food", "fat", 17.6), "high");
  assert.equal(band("food", "fat", undefined), "unknown");
});

test("FSA drink bands match Table 3", () => {
  assert.equal(band("drink", "sugars", 2.5), "low");
  assert.equal(band("drink", "sugars", 10.6), "medium");
  assert.equal(band("drink", "sugars", 11.3), "high");
  assert.equal(band("drink", "salt", 0.76), "high");
});

test("E-numbers: Latin, Cyrillic, spaces, suffixes", () => {
  const s = "сахар, эмульгатор Е322, разрыхлитель E 500ii, E-330, краситель E150d, e471";
  assert.deepEqual(extractENumbers(s).sort(), ["E150d", "E322", "E330", "E471", "E500"].sort());
  assert.deepEqual(extractENumbers("BE330 2330"), []);
});

test("additives found by code and by name", () => {
  const a = findAdditives("shakar, tartrazin, глутамат натрия, E999", additives).map((x) => x.code).sort();
  assert.deepEqual(a, ["E102", "E621", "E999"].sort());
});

test("score: clean product is 100 and complete", () => {
  const r = scoreProduct({ kind: "food", nutr: { sugars: 1, salt: 0.1, satfat: 0.5, fat: 2 }, additives: [] });
  assert.equal(r.score, 100); assert.equal(r.complete, true); assert.equal(r.grade, "good");
});

test("score: high sugar + high sat fat + colour", () => {
  const adds = findAdditives("E129", additives);
  const r = scoreProduct({ kind: "food", nutr: { sugars: 50, salt: 0.2, satfat: 10, fat: 30 }, additives: adds });
  assert.equal(r.score, 100 - 25 - 20 - 10 - 8);
  assert.equal(r.reasons[0].nutrient, "sugars");
});

test("score: unknown values are not penalised but flagged", () => {
  const r = scoreProduct({ kind: "food", nutr: { sugars: 30 }, additives: [] });
  assert.equal(r.score, 75); assert.equal(r.complete, false); assert.equal(r.missing, 3);
});

test("additive penalty is capped at 35", () => {
  const adds = findAdditives("E102 E104 E110 E122 E124 E129 E171", additives);
  const r = scoreProduct({ kind: "food", nutr: { sugars: 1, salt: 0.1, satfat: 0.1, fat: 0.1 }, additives: adds });
  assert.equal(r.score, 65);
});

test("parse nutrition from Russian and Uzbek label text", () => {
  const ru = parseNutrition("Пищевая ценность на 100 г: белки 6,5 г, жиры 30,2 г, в т.ч. насыщенные 14 г, углеводы 58 г, в т.ч. сахара 52,1 г, соль 0,25 г");
  assert.deepEqual(ru, { satfat: 14, fat: 30.2, sugars: 52.1, salt: 0.25 });
  const uz = parseNutrition("100 g da: oqsil 7 g, yog'lar 12 g, to'yingan yog'lar 4,5 g, uglevodlar 60 g, shakar 20 g, tuz 1,1 g");
  assert.equal(uz.fat, 12); assert.equal(uz.satfat, 4.5); assert.equal(uz.sugars, 20); assert.equal(uz.salt, 1.1);
  const na = parseNutrition("Sodium 0.4 g");
  assert.equal(na.salt, 1);
});

test("pack share uses WHO 5 g salt and 90 g sugars", () => {
  const s = packShare({ salt: 2, sugars: 45 }, 100);
  assert.equal(s.saltWho, 0.4); assert.equal(s.sugarsRi, 0.5);
});

test("alternatives only from same group and at least 10 points better", () => {
  const cat = [
    { id: "a", group: "x", kind: "food", nutr: { sugars: 50, salt: 0.1, satfat: 1, fat: 2 } },
    { id: "b", group: "x", kind: "food", nutr: { sugars: 4, salt: 0.1, satfat: 1, fat: 2 } },
    { id: "c", group: "y", kind: "food", nutr: { sugars: 1, salt: 0.1, satfat: 1, fat: 2 } },
  ];
  const sf = (p) => scoreProduct({ kind: p.kind, nutr: p.nutr, additives: [] });
  assert.deepEqual(alternatives(cat[0], cat, sf).map((x) => x.p.id), ["b"]);
});

test("parseNutrition ignores E-numbers in the ingredient list (OCR label)", () => {
  const txt = "Состав: сахар, мука, соль, краситель\nЕ129, ароматизатор.\nПищевая ценность на 100 г:\nЖиры 24 г, в т.ч. насыщенные 12 г\nУглеводы 62 г, в т.ч. сахара 38 г\nБелки 6 г. Соль 0,4 г.";
  const n = parseNutrition(txt);
  assert.equal(n.salt, 0.4);
  assert.equal(n.sugars, 38);
  assert.equal(n.satfat, 12);
  assert.equal(n.fat, 24);
});

test("sugary drinks get the UK SDIL extra penalty (5 g / 8 g per 100 ml)", () => {
  const coke = scoreProduct({ kind: "drink", nutr: { sugars: 10.6, salt: 0, satfat: 0, fat: 0 } });
  assert.equal(coke.score, 45);
  assert.equal(coke.grade, "poor");
  const lower = scoreProduct({ kind: "drink", nutr: { sugars: 6, salt: 0, satfat: 0, fat: 0 } });
  assert.equal(lower.score, 70);
  const water = scoreProduct({ kind: "drink", nutr: { sugars: 0, salt: 0, satfat: 0, fat: 0 } });
  assert.equal(water.score, 100);
});

test("two or more unknown values: no grade shown", () => {
  const r = scoreProduct({ kind: "food", nutr: { fat: 0.5 } });
  assert.equal(r.insufficient, true);
  assert.equal(r.grade, "unknown");
});
