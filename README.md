# Tarkib

Oziq-ovqat qadogʻining orqa tomonini suratga oling — Tarkib unga 0–100 ball qoʻyadi va sababini oʻzbek tilida tushuntiradi. Biror qiymat yorliqda boʻlmasa, taxmin qilmaydi, oʻrniga **?** koʻrsatadi. Bolali oilalar doʻkonda tez va toʻgʻri tanlashi uchun qilingan.

Sayt: https://tarkib.yuldshah.com

## Qanday ishlaydi
- **Ball — oʻzimizning qoidalarimiz.** Shakar, tuz, toʻyingan yogʻ va yogʻ uchun sogʻlom miqdor chegaralari (UK DH/FSA, 2016), shakarli ichimliklar uchun UK SDIL 5 g / 8 g chegaralari, E-qoʻshimchalar roʻyxati (har birida manba bilan). Ball 100 dan boshlanadi, har bir «oʻrtacha» yoki «koʻp» qiymat va qoʻshimchalar uchun ayiriladi. Ikki va undan ortiq qiymat nomaʼlum boʻlsa, ball qoʻyilmaydi. Hisob brauzerda, `app/js/score.js` faylida.
- **Yorliqni LLM oʻqiydi.** Surat serverga yuboriladi, LLM jadvaldagi raqamlarni va tarkib matnini koʻchiradi (OCR) va tarkibni oddiy oʻzbek tiliga oʻgiradi. Ballni LLM emas, yuqoridagi qoidalar hisoblaydi. Surat saqlanmaydi.
- **Zaxira yoʻl:** LLM ishlamasa, yorliq telefonning oʻzida Tesseract.js bilan oʻqiladi.
- **Katalog:** Oʻzbekistonda sotiladigan 52 ta mahsulot, nom yoki shtrix-kod boʻyicha qidiriladi.

Saytda oʻzbek va rus tillari bor.

## Ishga tushirish
Python 3 kerak, boshqa paket shart emas.
```
cp .env.example .env     # LLM_API_URL, LLM_API_KEY, LLM_MODEL ni yozing
sh scripts/run.sh        # http://127.0.0.1:8795
```
Kalitsiz ham sayt ochiladi, faqat surat oʻqish oʻchiq boʻladi (Tesseract zaxirasi ishlaydi).

Testlar (Node 18+): `npm test`

## Tuzilma
```
app/        sayt (index.html, styles.css, js/, data/, icons/, fonts/)
app/js/score.js        ball qoidalari
app/data/products.json katalog (Open Food Facts)
app/data/additives.json E-qoʻshimchalar va manbalar
server/serve.py        statik fayllar + POST /api/read-label
scripts/    run.sh, tarkib.service (systemd namuna)
tests/      ball qoidalari testlari
SOURCES.md  barcha manbalar
```

## Gʻoya va maʼlumotlar
- Gʻoya Fransiyadagi **Yuka** ilovasidan olingan. Kod, dizayn va qoidalar — oʻzimizniki; Yuka nomi, dizayni yoki materiallari ishlatilmagan.
- Katalog maʼlumotlari [Open Food Facts](https://world.openfoodfacts.org) dan olingan, [ODbL](https://opendatacommons.org/licenses/odbl/1-0/) litsenziyasi asosida. © Open Food Facts hissadorlari. Har bir mahsulotda manba havolasi bor.
- Shrift: Urbanist (SIL OFL 1.1).

## Jamoa
**Shahriyor and Two Dinosaurs** — Yangi Oʻzbekiston Universiteti (New Uzbekistan University).

## Litsenziya
Kod — MIT, `LICENSE` faylida. Open Food Facts maʼlumotlari — ODbL.
