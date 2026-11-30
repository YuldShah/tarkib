#!/usr/bin/env python3
"""Tarkib server: static files plus one API route. Python standard library only.

Static files are read per request from TARKIB_ROOT (default: ../app), so swapping that folder needs no restart.
POST /api/read-label sends one label photo to an LLM, which transcribes what is printed
(nutrition table, ingredient list) into JSON. Scoring stays in the browser (js/score.js).
The photo is held in memory for the request only and is never written to disk.

Configuration (environment variables):
  LLM_API_URL   full URL of a Messages-style endpoint (POST, JSON body with model/system/messages)
  LLM_API_KEY   API key, sent in the x-api-key header
  LLM_MODEL     model id
  LLM_EXTRA_HEADERS  optional JSON object with extra request headers the provider needs
  PORT          listen port (default 8795), HOST listen address (default 127.0.0.1)
  TARKIB_ROOT   folder with the static app (default ../app next to this file)
  TARKIB_LOG    request log file (default api.log next to this file)
Without LLM_API_URL, LLM_API_KEY and LLM_MODEL the static site still works and the reader answers 503.
"""
import base64, hashlib, http.server, json, os, threading, time, urllib.error, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("TARKIB_ROOT", os.path.join(HERE, "..", "app"))
HOST = os.environ.get("HOST", "127.0.0.1")
PORT = int(os.environ.get("PORT", "8795"))
LOG_FILE = os.environ.get("TARKIB_LOG", os.path.join(HERE, "api.log"))
API_URL = os.environ.get("LLM_API_URL", "").strip()
API_KEY = os.environ.get("LLM_API_KEY", "").strip()
MODEL = os.environ.get("LLM_MODEL", "").strip()
EXTRA_HEADERS = json.loads(os.environ.get("LLM_EXTRA_HEADERS", "") or "{}")   # provider-specific headers, e.g. API version
TIMEOUT = 50.0
MAX_BYTES = 3 * 1024 * 1024
NOCACHE = (".html", ".js", ".css", ".json", ".webmanifest")
READER = bool(API_URL and API_KEY and MODEL)


class UpstreamError(Exception):
    def __init__(self, status, detail=""):
        super().__init__(status)
        self.status, self.detail = status, detail


NUM = {"type": ["number", "null"]}
STR = {"type": "string"}   # "" means not printed; the API caps nullable fields at 16, numbers need them more
SCHEMA = {
    "type": "object",
    "additionalProperties": False,
    "required": ["is_food_label", "product_name", "brand", "kind", "basis", "serving_size", "pack_size",
                 "pack_unit", "nutrition", "ingredients_original", "ingredients_language",
                 "ingredients_translated", "barcode", "unreadable_parts"],
    "properties": {
        "is_food_label": {"type": "boolean"},
        "product_name": STR,
        "brand": STR,
        "kind": {"type": "string", "enum": ["food", "drink"]},
        "basis": {"type": "string", "enum": ["per_100g", "per_100ml", "per_serving", "not_printed"]},
        "serving_size": NUM,
        "pack_size": NUM,
        "pack_unit": {"type": "string", "enum": ["g", "ml", "not_printed"]},
        "nutrition": {
            "type": "object",
            "additionalProperties": False,
            "required": ["fat_g", "saturated_fat_g", "carbohydrates_g", "sugars_g", "salt_g", "sodium_mg",
                         "protein_g", "energy_kcal"],
            "properties": {k: NUM for k in ["fat_g", "saturated_fat_g", "carbohydrates_g", "sugars_g", "salt_g",
                                            "sodium_mg", "protein_g", "energy_kcal"]},
        },
        "ingredients_original": STR,
        "ingredients_language": STR,
        "ingredients_translated": STR,
        "barcode": STR,
        "unreadable_parts": STR,
    },
}

SYSTEM = """You read photos of food and drink packaging for Tarkib, a public tool in Uzbekistan that turns a label into a 0-100 score. The numbers you return are scored by fixed rules and shown to shoppers as what the label says, so your job is transcription: report what is printed, and nothing else.

Why this matters: a number you estimate, round differently, or fill in from general knowledge about the product would be shown to a person as if the manufacturer printed it. A missing value is fine and is handled honestly downstream as "unknown". A guessed value is not.

Return one JSON object.

is_food_label: true when the photo shows packaging with a nutrition table or an ingredient list you can read at least partly. False for anything else (a face, a shelf from far away, a blank or fully blurred image); then leave every number null, every text field empty, and the rest at its "not printed" value.

Nutrition:
- Copy each value exactly as printed, as a number. Use the per 100 g or per 100 ml column when the label has one, and set basis to match. If the label gives values only per serving or per portion, set basis to per_serving, copy those values, and put the serving size (in g or ml) in serving_size. If no basis is stated, use not_printed.
- A field that is not printed is null. Many labels in this region print only protein, fat, carbohydrates and energy; sugars, saturated fat and salt are then null. Do not derive sugars from carbohydrates or salt from taste or product type.
- "of which sugars" / «в т.ч. сахара» / "shundan shakar" goes to sugars_g. "of which saturates" / «насыщенные жирные кислоты» / "to'yingan yog'lar" goes to saturated_fat_g. Salt goes to salt_g. Sodium goes to sodium_mg, converted to milligrams if printed in grams; leave salt_g null when only sodium is printed (the conversion is done downstream).
- A range such as "5-7 g" or a "less than" value: use the upper figure. A value you cannot read with confidence is null, and say which in unreadable_parts.
- Text fields that are not printed or not visible are an empty string, never a guess.
- energy_kcal is kilocalories, not kJ.

kind is "drink" for beverages (the table is per 100 ml, or the product is clearly a drink), otherwise "food".
pack_size and pack_unit: net quantity printed on the pack (for example 330 ml, 90 g). Not printed: null and "not_printed".
product_name and brand: as printed, in the script printed. Empty if not visible.
barcode: digits under the barcode if readable, else empty.

Ingredients:
- ingredients_original: the ingredient list exactly as printed, in its original language and script, as one line. Keep every E-number and every percentage. If the pack repeats the list in several languages, prefer Uzbek, then Russian, then English, then whatever is there. Empty when no ingredient list is visible.
- ingredients_language: that language's English name (for example "Russian").
- ingredients_translated: a faithful translation of ingredients_original into the target language named in the user message. Translate ingredient names; keep E-numbers, percentages and brand names unchanged; add nothing. If the original is already in the target language, repeat it. For Uzbek use the Latin alphabet, with ʻ (U+02BB) in oʻ and gʻ and ʼ (U+02BC) for the tutuq.

unreadable_parts: one short sentence in the target language naming anything on the label you could not read (glare, blur, cut off), or empty when everything was legible."""

# ---- limits: this endpoint spends the owner's API credit, so it is capped per visitor and per day.
_lock = threading.Lock()
_hits = {}          # ip -> [timestamps]
_day = {"d": "", "n": 0}
PER_IP_10MIN, PER_IP_DAY, GLOBAL_DAY = 8, 40, 600
_slots = threading.Semaphore(4)


def allow(ip):
    now = time.time()
    today = time.strftime("%Y-%m-%d", time.gmtime(now))
    with _lock:
        if _day["d"] != today:
            _day["d"], _day["n"] = today, 0
            _hits.clear()
        if _day["n"] >= GLOBAL_DAY:
            return False
        h = [t for t in _hits.get(ip, []) if now - t < 86400]
        if len(h) >= PER_IP_DAY or len([t for t in h if now - t < 600]) >= PER_IP_10MIN:
            _hits[ip] = h
            return False
        h.append(now)
        _hits[ip] = h
        _day["n"] += 1
        return True


def log(**kw):
    kw["ts"] = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    try:
        with _lock, open(LOG_FILE, "a") as f:
            f.write(json.dumps(kw, ensure_ascii=False) + "\n")
    except OSError:
        pass


def sniff(b):
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if b[:8] == b"\x89PNG\r\n\x1a\n":
        return "image/png"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    return None


def clean_num(v, hi):
    if isinstance(v, bool) or not isinstance(v, (int, float)):
        return None
    if v != v or v < 0 or v > hi:
        return None
    return round(float(v), 2)


def shape(d):
    """Deterministic post-processing: unit conversions only, never new values."""
    n = d.get("nutrition") or {}
    basis = d.get("basis")
    vals = {
        "fat": clean_num(n.get("fat_g"), 100), "satfat": clean_num(n.get("saturated_fat_g"), 100),
        "sugars": clean_num(n.get("sugars_g"), 100), "salt": clean_num(n.get("salt_g"), 100),
        "carbs": clean_num(n.get("carbohydrates_g"), 100), "protein": clean_num(n.get("protein_g"), 100),
        "kcal": clean_num(n.get("energy_kcal"), 2000),
    }
    sodium = clean_num(n.get("sodium_mg"), 100000)
    converted = []
    if vals["salt"] is None and sodium is not None:
        vals["salt"] = round(sodium / 1000 * 2.5, 2)   # EU 1169/2011: salt = sodium x 2.5
        converted.append("sodium")
    serving = clean_num(d.get("serving_size"), 5000)
    if basis == "per_serving":
        if serving and serving > 0:
            k = 100.0 / serving
            for key in vals:
                if vals[key] is not None:
                    vals[key] = round(vals[key] * k, 2)
            converted.append("serving")
        else:
            vals = {key: None for key in vals}   # per-serving figures with no serving size cannot be compared
    for key in ("fat", "satfat", "sugars", "salt", "carbs", "protein"):
        if vals[key] is not None and vals[key] > 100:
            vals[key] = None
    kind = "drink" if (d.get("kind") == "drink" or basis == "per_100ml") else "food"
    pack = clean_num(d.get("pack_size"), 100000)
    txt = lambda k: (d.get(k) or "").strip() or None  # noqa: E731
    bc = "".join(c for c in (d.get("barcode") or "") if c.isdigit())
    return {
        "ok": True, "name": txt("product_name"), "brand": txt("brand"), "kind": kind, "basis": basis,
        "nutr": {k: vals[k] for k in ("sugars", "salt", "satfat", "fat") if vals[k] is not None},
        "extra": {k: vals[k] for k in ("carbs", "protein", "kcal") if vals[k] is not None},
        "converted": converted, "serving": serving, "packG": pack if d.get("pack_unit") in ("g", "ml") else None,
        "ingredients": txt("ingredients_original"), "ingredientsLang": txt("ingredients_language"),
        "ingredientsTr": txt("ingredients_translated"), "barcode": bc if 8 <= len(bc) <= 14 else None,
        "unreadable": txt("unreadable_parts"),
    }


def call_llm(body):
    """POST one request to the Messages endpoint; one retry on 408/409/429/5xx and network errors."""
    data = json.dumps(body).encode("utf-8")
    headers = {"content-type": "application/json", "x-api-key": API_KEY, **EXTRA_HEADERS}
    for attempt in (0, 1):
        req = urllib.request.Request(API_URL, data=data, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            try:
                err = json.loads(e.read().decode("utf-8", "replace")).get("error") or {}
                detail = str(err.get("message", ""))[:300]
            except (ValueError, AttributeError):
                detail = ""
            if attempt == 0 and (e.code in (408, 409, 429) or e.code >= 500):
                time.sleep(1.0)
                continue
            raise UpstreamError(e.code, detail)
        except (urllib.error.URLError, TimeoutError, OSError) as e:
            if attempt == 0:
                time.sleep(1.0)
                continue
            raise UpstreamError("network", type(e).__name__)


def read_label(img, media_type, lang):
    target = "Russian" if lang == "ru" else "Uzbek (Latin script)"
    resp = call_llm({
        "model": MODEL,
        "max_tokens": 8000,
        "system": SYSTEM,
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
        "messages": [{"role": "user", "content": [
            {"type": "image", "source": {"type": "base64", "media_type": media_type,
                                         "data": base64.standard_b64encode(img).decode("ascii")}},
            {"type": "text", "text": "Target language: %s. Read this label." % target},
        ]}],
    })
    if resp.get("stop_reason") in ("refusal", "max_tokens"):
        return None, resp
    text = next((b.get("text") for b in resp.get("content") or [] if b.get("type") == "text"), None)
    return (json.loads(text) if text else None), resp


class H(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript; charset=utf-8", ".json": "application/json; charset=utf-8",
        ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
        ".svg": "image/svg+xml", ".webp": "image/webp", ".webmanifest": "application/manifest+json"}

    def __init__(self, *a, **k):
        super().__init__(*a, directory=ROOT, **k)

    def end_headers(self):
        p = self.path.split("?", 1)[0]
        if p.endswith("/") or p.endswith(NOCACHE) or p.startswith("/api/"):
            # no-store, not just no-cache: the CDN in front rewrites weaker headers on .js/.css to a 4-hour browser cache
            self.send_header("Cache-Control", "no-store, max-age=0")
            self.send_header("CDN-Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path.split("?", 1)[0] == "/api/health":
            return self.send_json(200, {"reader": READER})
        if self.path.startswith("/api/"):
            return self.send_json(404, {"ok": False, "error": "not_found"})
        return super().do_GET()

    def do_POST(self):
        path, _, query = self.path.partition("?")
        if path != "/api/read-label":
            return self.send_json(404, {"ok": False, "error": "not_found"})
        if not READER:
            return self.send_json(503, {"ok": False, "error": "unavailable"})
        ip = (self.headers.get("CF-Connecting-IP") or self.headers.get("X-Forwarded-For", "").split(",")[0].strip()
              or self.client_address[0])
        who = hashlib.sha256(ip.encode()).hexdigest()[:10]
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = 0
        if size <= 0 or size > MAX_BYTES:
            return self.send_json(413, {"ok": False, "error": "too_large"})
        img = self.rfile.read(size)
        media_type = sniff(img)
        if not media_type:
            return self.send_json(415, {"ok": False, "error": "not_image"})
        if not allow(ip):
            log(who=who, status="limited")
            return self.send_json(429, {"ok": False, "error": "limit"})
        lang = "ru" if "lang=ru" in query else "uz"
        t0 = time.time()
        if not _slots.acquire(timeout=20):
            return self.send_json(503, {"ok": False, "error": "busy"})
        try:
            data, resp = read_label(img, media_type, lang)
        except UpstreamError as e:
            if e.status == 429:
                log(who=who, status="upstream_429")
                return self.send_json(503, {"ok": False, "error": "busy"})
            if e.status in (401, 403):
                log(who=who, status="auth", detail=str(e.status))
                return self.send_json(503, {"ok": False, "error": "unavailable"})
            log(who=who, status="upstream_%s" % e.status, detail=e.detail)
            return self.send_json(502, {"ok": False, "error": "upstream"})
        except (ValueError, KeyError, AttributeError) as e:
            log(who=who, status="bad_json", detail=type(e).__name__)
            return self.send_json(502, {"ok": False, "error": "upstream"})
        finally:
            _slots.release()
        u = resp.get("usage") or {}
        ms = int((time.time() - t0) * 1000)
        if not data:
            log(who=who, status="stop_%s" % resp.get("stop_reason"), ms=ms)
            return self.send_json(502, {"ok": False, "error": "upstream"})
        log(who=who, status="ok" if data.get("is_food_label") else "not_label", ms=ms, bytes=size,
            tin=u.get("input_tokens"), tout=u.get("output_tokens"))
        if not data.get("is_food_label"):
            return self.send_json(200, {"ok": False, "error": "not_label"})
        return self.send_json(200, shape(data))


if __name__ == "__main__":
    if not READER:
        print("label reader disabled: set LLM_API_URL, LLM_API_KEY and LLM_MODEL", flush=True)
    http.server.ThreadingHTTPServer((HOST, PORT), H).serve_forever()
