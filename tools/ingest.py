#!/usr/bin/env python3
"""Fetch earthquake / tsunami / weather / disaster feeds for Japan and write an
offline snapshot to data/events.js, which the web app loads at start-up.

Runs server-side, so it can reach feeds that a browser cannot (CORS,
blocked networks) and keep a snapshot for offline use. Standard library only.

  python3 tools/ingest.py                 # one-off update
  python3 tools/ingest.py --loop 300      # update every 5 minutes
  python3 tools/ingest.py --loop 300 --serve 8000   # ...and serve the site on :8000
"""
import argparse
import datetime as dt
import functools
import http.server
import json
import pathlib
import re
import threading
import time
import urllib.request

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "events.js"
GEO = ROOT / "data" / "japan-geo.js"
KEEP_DAYS = 35
BBOX = dict(min_lat=18, max_lat=48, min_lon=120, max_lon=156)
VERSION = (ROOT / "VERSION").read_text(encoding="utf-8").strip()
UA = f"japan-events-map/{VERSION} (offline snapshot tool)"


def load_js_assign(path, name):
    text = path.read_text(encoding="utf-8")
    m = re.search(r"window\." + name + r"\s*=\s*(.*?);\s*$", text, re.S | re.M)
    return json.loads(m.group(1)) if m else None


PREFS = load_js_assign(GEO, "JAPAN_PREFS")
REGION = (load_js_assign(ROOT / "data" / "region.js", "JAPAN_REGION") or {}).get("ring")


def in_region(lon, lat):
    """Point-in-polygon test against data/region.js (mirrors inRegion() in js/app.js)."""
    if not REGION:
        return True
    inside, j = False, len(REGION) - 1
    for i, (xi, yi) in enumerate(REGION):
        xj, yj = REGION[j]
        if (yi > lat) != (yj > lat) and lon < (xj - xi) * (lat - yi) / (yj - yi) + xi:
            inside = not inside
        j = i
    return inside
PREF = {p["id"]: p for p in PREFS}


def get_json(url, timeout=20):
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def ms(d):
    return int(d.timestamp() * 1000)


def jst(s):
    s = s.strip().replace("/", "-").replace(" ", "T")
    return ms(dt.datetime.fromisoformat(s).replace(tzinfo=dt.timezone(dt.timedelta(hours=9))))


def iso_ms(s):
    return ms(dt.datetime.fromisoformat(s.replace("Z", "+00:00")))


SHINDO = {10: "1", 20: "2", 30: "3", 40: "4", 45: "5-", 50: "5+", 55: "6-", 60: "6+", 70: "7"}


def quake_severity(mag, shindo):
    s = 1
    if mag is not None:
        s = 1 if mag < 4 else 2 if mag < 5 else 3 if mag < 6 else 4 if mag < 7 else 5
    if shindo:
        s = max(s, {"1": 1, "2": 1, "3": 2, "4": 3, "5-": 4, "5+": 4, "6-": 5, "6+": 5, "7": 5}.get(shindo, 1))
    return s


# JMA tsunami forecast areas -> coastal point (data/tsunami-areas.js, shared with js/sources.js).
TSUNAMI_AREAS = load_js_assign(ROOT / "data" / "tsunami-areas.js", "JAPAN_TSUNAMI_AREAS") or {}


def place_lookup(name):
    if name in TSUNAMI_AREAS:
        return tuple(TSUNAMI_AREAS[name])
    # Fallback for a name missing from the table: centre of the prefecture it starts with.
    for p in PREFS:
        base = p["ja"] if p["ja"] == "北海道" else re.sub(r"[都府県]$", "", p["ja"])
        if name.startswith(base):
            return p["c"][1], p["c"][0], p["id"]
    return None


# JMA warning codes, as used since JMA's warning system changed on 2026-05-28 (mirrors js/sources.js).
# Level: 1 minor advisory, 2 advisory (Lv2), 3 warning (Lv3), 4 danger warning (Lv4), 5 emergency warning (Lv5).
JMA_WARN = {
    "10": ("大雨注意報", "Heavy rain advisory (Lv2)", 2), "03": ("大雨警報", "Heavy rain warning (Lv3)", 3),
    "43": ("大雨危険警報", "Heavy rain danger warning (Lv4)", 4), "33": ("大雨特別警報", "Heavy rain EMERGENCY (Lv5)", 5),
    "29": ("土砂災害注意報", "Landslide advisory (Lv2)", 2), "09": ("土砂災害警報", "Landslide warning (Lv3)", 3),
    "49": ("土砂災害危険警報", "Landslide danger warning (Lv4)", 4), "39": ("土砂災害特別警報", "Landslide EMERGENCY (Lv5)", 5),
    "19": ("高潮注意報", "Storm surge advisory (Lv2)", 2), "08": ("高潮警報", "Storm surge warning (Lv3)", 3),
    "48": ("高潮危険警報", "Storm surge danger warning (Lv4)", 4), "38": ("高潮特別警報", "Storm surge EMERGENCY (Lv5)", 5),
    "15": ("強風注意報", "Strong wind advisory", 2), "05": ("暴風警報", "Storm warning", 3), "35": ("暴風特別警報", "Storm EMERGENCY", 5),
    "13": ("風雪注意報", "Wind & snow advisory", 2), "02": ("暴風雪警報", "Blizzard warning", 3), "32": ("暴風雪特別警報", "Blizzard EMERGENCY", 5),
    "12": ("大雪注意報", "Heavy snow advisory", 2), "06": ("大雪警報", "Heavy snow warning", 3), "36": ("大雪特別警報", "Heavy snow EMERGENCY", 5),
    "16": ("波浪注意報", "High wave advisory", 2), "07": ("波浪警報", "High wave warning", 3), "37": ("波浪特別警報", "High wave EMERGENCY", 5),
    "14": ("雷注意報", "Thunder advisory", 1), "17": ("融雪注意報", "Snowmelt advisory", 1), "20": ("濃霧注意報", "Dense fog advisory", 1),
    "21": ("乾燥注意報", "Dry air advisory", 1), "22": ("なだれ注意報", "Avalanche advisory", 1), "23": ("低温注意報", "Low temperature advisory", 1),
    "24": ("霜注意報", "Frost advisory", 1), "25": ("着氷注意報", "Icing advisory", 1), "26": ("着雪注意報", "Snow accretion advisory", 1),
}
# The pre-2026-05-28 feed still answers but froze at the switch: treat an old newest bulletin as a failure.
JMA_STALE_MS = 48 * 3600e3


# ---------------------------------------------------------------- sources
def src_p2p_quakes():
    out, seen = [], set()
    for r in get_json("https://api.p2pquake.net/v2/history?codes=551&limit=100"):
        e = r.get("earthquake") or {}
        h = e.get("hypocenter")
        if not h or not (h.get("latitude", -200) > -90 and h.get("longitude", -200) > -180):
            continue
        key = (e["time"], h.get("name"))
        if key in seen:
            continue
        seen.add(key)
        mag = h["magnitude"] if h.get("magnitude", -1) >= 0 else None
        depth = h["depth"] if h.get("depth", -1) >= 0 else None
        sc = SHINDO.get(e.get("maxScale"))
        ts = {"Unknown": "Tsunami: unknown", "Checking": "Tsunami: under assessment",
              "NonEffective": "Tsunami: slight sea-level change possible", "Watch": "Tsunami ADVISORY issued",
              "Warning": "Tsunami WARNING issued"}.get(e.get("domesticTsunami"), "")
        out.append(dict(
            id="jma-eq-%s-%d%d" % (re.sub(r"\D", "", e["time"])[:14], round(h["latitude"] * 10), round(h["longitude"] * 10)),
            type="earthquake", time=jst(e["time"]), lat=h["latitude"], lon=h["longitude"],
            title=("M%.1f · " % mag if mag is not None else "") + (h.get("name") or "Earthquake"),
            place=h.get("name") or "", mag=mag, depth=depth, intensity=sc, severity=quake_severity(mag, sc),
            source="JMA via P2PQuake", url="https://www.jma.go.jp/bosai/map.html#contents=earthquake_map",
            desc="\n".join(x for x in [f"Max seismic intensity (shindo) {sc}" if sc else "",
                                         f"Depth {depth} km" if depth is not None else "", ts] if x)))
    return out


def src_usgs():
    start = (dt.datetime.now(dt.timezone.utc) - dt.timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%S")
    d = get_json("https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=%s"
                 "&minlatitude=%s&maxlatitude=%s&minlongitude=%s&maxlongitude=%s&minmagnitude=2.5&orderby=time&limit=1000"
                 % (start, BBOX["min_lat"], BBOX["max_lat"], BBOX["min_lon"], BBOX["max_lon"]))
    out = []
    for f in d["features"]:
        p = f["properties"]
        lon, lat, depth = f["geometry"]["coordinates"]
        mag = p.get("mag")
        out.append(dict(
            id="usgs-" + f["id"], type="earthquake", time=p["time"], lat=lat, lon=lon,
            title="M%s · %s" % ("%.1f" % mag if mag is not None else "?", p.get("place") or "Earthquake"),
            place=p.get("place") or "", mag=mag, depth=round(depth) if depth is not None else None,
            severity=quake_severity(mag, None), source="USGS", url=p.get("url"),
            desc="\n".join(x for x in ["Tsunami flag set by USGS" if p.get("tsunami") else "",
                                         "PAGER alert: " + p["alert"] if p.get("alert") else ""] if x)))
    return out


TSUNAMI_GRADE = {"MajorWarning": ("大津波警報", "Major tsunami warning", 5), "Warning": ("津波警報", "Tsunami warning", 4),
                 "Watch": ("津波注意報", "Tsunami advisory", 2), "Unknown": ("津波情報", "Tsunami info", 1)}


def src_p2p_tsunami():
    # /v2/jma/tsunami keeps past bulletins; /v2/history only holds the last few days.
    return parse_tsunami(get_json("https://api.p2pquake.net/v2/jma/tsunami?limit=10"))


def parse_tsunami(d):
    """Each JMA bulletin lists every area under a warning or advisory at that moment, and a
    cancelled bulletin (no areas) lifts them all. So only the newest bulletin counts: its
    areas become events, and every other area is marked as lifted (mirrors js/sources.js)."""
    def issued(r):
        return jst((r.get("issue") or {}).get("time") or r["time"])
    if not d:
        return []  # no bulletins at all: nothing to go on, change nothing
    latest = max(d, key=issued)
    out, active = [], set()
    t = issued(latest)
    for a in [] if latest.get("cancelled") else latest.get("areas") or []:
        if a["name"] in active:
            continue
        loc = place_lookup(a["name"])
        if not loc:
            print(f"    tsunami area has no location: {a['name']}")
            continue
        active.add(a["name"])
        g = TSUNAMI_GRADE.get(a.get("grade"), TSUNAMI_GRADE["Unknown"])
        mh = (a.get("maxHeight") or {}).get("description")
        fa = (a.get("firstHeight") or {}).get("arrivalTime")
        out.append(dict(
            id=f"jma-ts-{a['name']}-{t}", group="ts:" + a["name"], type="tsunami", time=t,
            lat=loc[0], lon=loc[1], pref=loc[2], title=f"{g[1]} · {a['name']}", place=a["name"],
            severity=g[2], source="JMA via P2PQuake", url="https://www.jma.go.jp/bosai/map.html#contents=tsunami",
            desc="\n".join(x for x in [g[0], f"Expected height: {mh}" if mh else "",
                                         f"First wave: {fa}" if fa else ("Arrival imminent" if a.get("immediate") else "")] if x)))
    names = set(TSUNAMI_AREAS) | {a["name"] for r in d for a in r.get("areas") or []}
    out.extend(dict(_clear=True, group="ts:" + n) for n in sorted(names - active))
    return out


def src_jma_warnings():
    d = get_json("https://www.jma.go.jp/bosai/warning/data/r8/map.json")
    newest = max((iso_ms(r["reportDatetime"]) for r in d if r.get("reportDatetime")), default=0)
    if ms(dt.datetime.now(dt.timezone.utc)) - newest > JMA_STALE_MS:
        when = dt.datetime.fromtimestamp(newest / 1000, dt.timezone.utc).date() if newest else "missing"
        raise RuntimeError(f"stale feed, newest bulletin {when}")
    return parse_jma_warnings(d)


def parse_jma_warnings(d):
    """One bulletin per forecast office and bulletin type, each the latest of its kind, so the
    active codes of a prefecture are everything currently issued or continued across them."""
    by_pref = {}
    for rep in d:
        t = iso_ms(rep["reportDatetime"]) if rep.get("reportDatetime") else 0
        w = rep.get("warning") or {}
        for it in (w.get("class10Items") or []) + (w.get("class20Items") or []):
            try:
                pref = int(str(it["areaCode"])[:2])
            except (KeyError, ValueError):
                continue
            if pref not in PREF:
                continue
            rec = by_pref.setdefault(pref, {"t": 0, "codes": set()})
            rec["t"] = max(rec["t"], t)
            for k in it.get("kinds", []):
                st = k.get("status") or ""
                if k.get("code") and st and not re.search("解除|発表警報・注意報はなし", st):
                    rec["codes"].add(k["code"])
    out = []
    for pref, rec in by_pref.items():
        p = PREF[pref]
        base = dict(group=f"wx:jma:{pref}", type="weather", lat=p["c"][1], lon=p["c"][0], pref=pref,
                    source="JMA", url="https://www.jma.go.jp/bosai/warning/")
        if not rec["codes"]:
            out.append(dict(base, id=f"jma-wx-{pref}-clear", _clear=True, time=rec["t"]))
            continue
        items = sorted((JMA_WARN.get(c, (f"警報等 {c}", f"Warning code {c}", 2)) for c in sorted(rec["codes"])), key=lambda i: -i[2])
        level, warns = items[0][2], [i for i in items if i[2] >= 3]
        head = warns or items  # name the warnings; advisories only if there are none
        out.append(dict(
            base, id=f"jma-wx-{pref}-" + "".join(sorted(rec["codes"])), time=rec["t"],
            title=f"{head[0][1]}{' +%d' % (len(head) - 1) if len(head) > 1 else ''} · {p['en']}",
            place=f"{p['en']} {p['ja']}", severity=level if level != 3 else 4 if len(warns) > 2 else 3,
            advisory=True if level < 3 else None,
            desc="\n".join(f"{i[0]}  {i[1]}" for i in items)))
    return out


def src_open_meteo():
    lats = ",".join(str(p["c"][1]) for p in PREFS)
    lons = ",".join(str(p["c"][0]) for p in PREFS)
    d = get_json(f"https://api.open-meteo.com/v1/forecast?latitude={lats}&longitude={lons}"
                 "&current=temperature_2m,precipitation,snowfall,wind_gusts_10m,weather_code&wind_speed_unit=ms&timezone=GMT")
    d = d if isinstance(d, list) else [d]
    out = []
    for p, loc in zip(PREFS, d):
        c = (loc or {}).get("current")
        if not c:
            continue
        t = iso_ms(c["time"] + "Z")
        hour = c["time"][:13]

        def add(kind, title, sev, desc):
            out.append(dict(id=f"om-{p['id']}-{kind}-{hour}", group=f"wx:om:{p['id']}:{kind}", type="weather", time=t,
                            lat=p["c"][1], lon=p["c"][0], pref=p["id"], title=f"{title} · {p['en']}",
                            place=f"{p['en']} {p['ja']}", severity=sev, source="Open-Meteo (model)",
                            url="https://open-meteo.com/", desc=desc))
        pr, gu, sn, wc, te = (c.get(k) or 0 for k in ("precipitation", "wind_gusts_10m", "snowfall", "weather_code", "temperature_2m"))
        if pr >= 10: add("rain", "Heavy rain", 4 if pr >= 30 else 3 if pr >= 20 else 2, f"Precipitation {pr} mm (model, current interval)")
        if gu >= 20: add("wind", "Strong gusts", 4 if gu >= 30 else 3, f"Wind gusts {gu} m/s")
        if sn >= 2: add("snow", "Heavy snow", 3 if sn >= 5 else 2, f"Snowfall {sn} cm")
        if wc >= 95: add("storm", "Thunderstorm", 3 if wc >= 96 else 2, f"WMO weather code {wc}")
        if te >= 35: add("heat", "Extreme heat", 4 if te >= 38 else 3, f"Temperature {te} °C")
    return out


def src_gdacs():
    frm = (dt.date.today() - dt.timedelta(days=30)).isoformat()
    d = get_json(f"https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;VO;FL;WF;DR&fromDate={frm}")
    TYPE = {"TC": "typhoon", "VO": "volcano", "FL": "event", "WF": "event", "DR": "event"}
    LABEL = {"TC": "Tropical cyclone", "VO": "Volcanic activity", "FL": "Flood", "WF": "Wildfire", "DR": "Drought"}
    SEV = {"Green": 2, "Orange": 4, "Red": 5}
    out = []
    for f in (d or {}).get("features", []):
        p, g = f.get("properties") or {}, f.get("geometry") or {}
        if g.get("type") != "Point" or p.get("eventtype") not in TYPE:
            continue
        lon, lat = g["coordinates"][:2]
        if not (BBOX["min_lat"] <= lat <= BBOX["max_lat"] and BBOX["min_lon"] <= lon <= BBOX["max_lon"]):
            continue
        et = p["eventtype"]
        try:
            t = iso_ms(p.get("todate") or p.get("fromdate"))
        except (TypeError, ValueError):
            continue
        out.append(dict(
            id=f"gdacs-{et}-{p.get('eventid')}-{p.get('episodeid', 0)}", group=f"gdacs:{et}:{p.get('eventid')}",
            type=TYPE[et], time=t, lat=lat, lon=lon,
            title=f"{LABEL[et]} · {p.get('name') or p.get('eventname') or p.get('country') or ''}".strip(" ·"),
            place=p.get("country") or "", severity=SEV.get(p.get("alertlevel"), 2), source="GDACS",
            url=(p.get("url") or {}).get("report") or "https://www.gdacs.org/",
            desc="\n".join(x for x in [p.get("description") or "", f"Alert level: {p['alertlevel']}" if p.get("alertlevel") else ""] if x)))
    return out


SOURCES = [("JMA earthquakes (P2PQuake)", src_p2p_quakes), ("USGS", src_usgs), ("JMA tsunami (P2PQuake)", src_p2p_tsunami),
           ("JMA weather warnings", src_jma_warnings), ("Open-Meteo", src_open_meteo), ("GDACS", src_gdacs)]


# ---------------------------------------------------------------- merge (mirrors js/app.js)
def same_quake(a, b):
    return abs(a["time"] - b["time"]) < 90e3 and abs(a["lat"] - b["lat"]) < 1.5 and abs(a["lon"] - b["lon"]) < 1.5


def merge(store, incoming):
    groups = {}
    for e in store.values():
        if e.get("group") and (e["group"] not in groups or groups[e["group"]]["time"] < e["time"]):
            groups[e["group"]] = e
    for e in incoming:
        if e.get("_clear"):
            for x in store.values():
                if x.get("group") == e["group"] and not x.get("ended"):
                    x["ended"] = True
            continue
        if not in_region(e["lon"], e["lat"]):
            continue
        if e["id"].startswith("usgs-") and any(x["id"].startswith("jma-eq") and same_quake(x, e) for x in store.values()):
            continue
        if e["id"].startswith("jma-eq"):
            for k in [k for k, x in store.items() if k.startswith("usgs-") and same_quake(x, e)]:
                del store[k]
        g = e.get("group")
        if g:
            prev = groups.get(g)
            if prev and prev["id"] != e["id"] and abs(prev["time"] - e["time"]) < 48 * 3600e3:
                if prev["time"] > e["time"]:
                    continue
                store.pop(prev["id"], None)
            groups[g] = e
        store[e["id"]] = {k: v for k, v in e.items() if v is not None}


def run_once():
    existing = load_js_assign(OUT, "SEED_EVENTS") if OUT.exists() else None
    store = {e["id"]: e for e in existing or []}
    ok = 0
    for name, fn in SOURCES:
        try:
            evs = fn()
            merge(store, evs)
            ok += 1
            print(f"  ✓ {name:32s} {sum(not e.get('_clear') for e in evs):4d} items")
        except Exception as ex:  # noqa: BLE001 - report and continue with other feeds
            print(f"  ✗ {name:32s} {type(ex).__name__}: {ex}")
    cutoff = ms(dt.datetime.now(dt.timezone.utc)) - KEEP_DAYS * 86400e3
    events = sorted((e for e in store.values() if e["time"] >= cutoff and in_region(e["lon"], e["lat"])), key=lambda e: -e["time"])
    if ok:
        now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        tmp = OUT.with_suffix(".tmp")
        tmp.write_text("/* Offline snapshot generated by tools/ingest.py — do not edit by hand. */\n"
                       f"window.SEED_UPDATED = {json.dumps(now)};\n"
                       f"window.SEED_EVENTS = {json.dumps(events, ensure_ascii=False, separators=(',', ':'))};\n",
                       encoding="utf-8")
        tmp.replace(OUT)
        print(f"Wrote {len(events)} events to {OUT.relative_to(ROOT)} ({ok}/{len(SOURCES)} sources ok)")
    else:
        print("No source reachable — snapshot left unchanged.")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--version", action="version", version=f"Japan Events Map {VERSION}")
    ap.add_argument("--loop", type=int, metavar="SECONDS", help="repeat every N seconds")
    ap.add_argument("--serve", type=int, metavar="PORT", help="also serve the site on this port")
    ap.add_argument("--host", default="127.0.0.1", help="bind address for --serve (default 127.0.0.1)")
    a = ap.parse_args()
    if a.serve:
        handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=str(ROOT))
        srv = http.server.ThreadingHTTPServer((a.host, a.serve), handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        print(f"Serving {ROOT} at http://{a.host}:{a.serve}/")
    while True:
        print(dt.datetime.now().strftime("[%Y-%m-%d %H:%M:%S] ingesting…"))
        run_once()
        if not a.loop:
            break
        time.sleep(a.loop)
    if a.serve and not a.loop:
        print("Serving until Ctrl+C")
        try:
            while True:
                time.sleep(3600)
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()
