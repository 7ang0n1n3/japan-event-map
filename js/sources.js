/* Japan Events Map — live data sources.
 * Every source returns normalised events:
 *   { id, type, time(ms), lat, lon, title, place, severity(1-5), source, url, desc,
 *     mag?, depth?, intensity?, pref?, group?, ended? }
 * Browsers fetch these directly when online. Sources that block cross-origin requests
 * are covered by tools/ingest.py, which writes data/events.js for offline use.
 */
(function () {
  'use strict';
  const BBOX = { minLat: 18, maxLat: 48, minLon: 120, maxLon: 156 };
  const inBox = (lat, lon) => lat >= BBOX.minLat && lat <= BBOX.maxLat && lon >= BBOX.minLon && lon <= BBOX.maxLon;
  const PREFS = window.JAPAN_PREFS || [];
  const PREF_BY_ID = new Map(PREFS.map((p) => [p.id, p]));

  // "2026/12/06 12:30:00(.123)" (JST, no zone) -> epoch ms
  const jst = (s) => new Date(String(s).trim().replace(/\//g, '-').replace(' ', 'T') + '+09:00').getTime();

  async function getJSON(url, timeout = 15000) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), timeout);
    try {
      const r = await fetch(url, { signal: ctl.signal, cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return await r.json();
    } catch (e) {
      if (e.name === 'AbortError') throw new Error('timeout');
      if (e instanceof TypeError) throw new Error('blocked / unreachable');
      throw e;
    } finally { clearTimeout(t); }
  }

  /* ---------- shared helpers (mirrored in tools/ingest.py) ---------- */
  const SHINDO = { 10: '1', 20: '2', 30: '3', 40: '4', 45: '5-', 50: '5+', 55: '6-', 60: '6+', 70: '7' };
  function quakeSeverity(mag, shindo) {
    let s = 1;
    if (mag != null) s = mag < 4 ? 1 : mag < 5 ? 2 : mag < 6 ? 3 : mag < 7 ? 4 : 5;
    if (shindo) {
      const v = { '1': 1, '2': 1, '3': 2, '4': 3, '5-': 4, '5+': 4, '6-': 5, '6+': 5, '7': 5 }[shindo] || 1;
      s = Math.max(s, v);
    }
    return s;
  }

  // JMA tsunami forecast areas -> coastal point (data/tsunami-areas.js, shared with tools/ingest.py).
  const TSUNAMI_AREAS = window.JAPAN_TSUNAMI_AREAS || {};
  function placeLookup(name) {
    if (!name) return null;
    const a = TSUNAMI_AREAS[name];
    if (a) return { lat: a[0], lon: a[1], pref: a[2] };
    // Fallback for a name missing from the table: centre of the prefecture it starts with.
    for (const p of PREFS) {
      const base = p.ja === '北海道' ? '北海道' : p.ja.replace(/[都府県]$/, '');
      if (name.startsWith(base)) return { lat: p.c[1], lon: p.c[0], pref: p.id };
    }
    return null;
  }
  const prefCentre = (id) => { const p = PREF_BY_ID.get(id); return p ? { lat: p.c[1], lon: p.c[0] } : null; };

  // JMA warning codes, as used since JMA's warning system changed on 2026-05-28
  // (code table from the JMA warnings page). Level: 1 minor advisory, 2 advisory (Lv2),
  // 3 warning (Lv3), 4 danger warning (Lv4), 5 emergency warning (Lv5).
  const JMA_WARN = {
    '10': ['大雨注意報', 'Heavy rain advisory (Lv2)', 2], '03': ['大雨警報', 'Heavy rain warning (Lv3)', 3],
    '43': ['大雨危険警報', 'Heavy rain danger warning (Lv4)', 4], '33': ['大雨特別警報', 'Heavy rain EMERGENCY (Lv5)', 5],
    '29': ['土砂災害注意報', 'Landslide advisory (Lv2)', 2], '09': ['土砂災害警報', 'Landslide warning (Lv3)', 3],
    '49': ['土砂災害危険警報', 'Landslide danger warning (Lv4)', 4], '39': ['土砂災害特別警報', 'Landslide EMERGENCY (Lv5)', 5],
    '19': ['高潮注意報', 'Storm surge advisory (Lv2)', 2], '08': ['高潮警報', 'Storm surge warning (Lv3)', 3],
    '48': ['高潮危険警報', 'Storm surge danger warning (Lv4)', 4], '38': ['高潮特別警報', 'Storm surge EMERGENCY (Lv5)', 5],
    '15': ['強風注意報', 'Strong wind advisory', 2], '05': ['暴風警報', 'Storm warning', 3], '35': ['暴風特別警報', 'Storm EMERGENCY', 5],
    '13': ['風雪注意報', 'Wind & snow advisory', 2], '02': ['暴風雪警報', 'Blizzard warning', 3], '32': ['暴風雪特別警報', 'Blizzard EMERGENCY', 5],
    '12': ['大雪注意報', 'Heavy snow advisory', 2], '06': ['大雪警報', 'Heavy snow warning', 3], '36': ['大雪特別警報', 'Heavy snow EMERGENCY', 5],
    '16': ['波浪注意報', 'High wave advisory', 2], '07': ['波浪警報', 'High wave warning', 3], '37': ['波浪特別警報', 'High wave EMERGENCY', 5],
    '14': ['雷注意報', 'Thunder advisory', 1], '17': ['融雪注意報', 'Snowmelt advisory', 1], '20': ['濃霧注意報', 'Dense fog advisory', 1],
    '21': ['乾燥注意報', 'Dry air advisory', 1], '22': ['なだれ注意報', 'Avalanche advisory', 1], '23': ['低温注意報', 'Low temperature advisory', 1],
    '24': ['霜注意報', 'Frost advisory', 1], '25': ['着氷注意報', 'Icing advisory', 1], '26': ['着雪注意報', 'Snow accretion advisory', 1],
  };
  // The pre-2026-05-28 feed (bosai/warning/data/warning/map.json) still answers but froze at the switch.
  // If the newest bulletin is older than this, report the source as failed instead of "no warnings".
  const JMA_STALE_MS = 48 * 36e5;

  /* ---------------- Sources ---------------- */
  const sources = [
    {
      id: 'p2p-quake', name: 'JMA earthquakes (P2PQuake)', types: ['earthquake'],
      async fetch() {
        const d = await getJSON('https://api.p2pquake.net/v2/history?codes=551&limit=100');
        const out = [], seen = new Set();
        for (const r of d) { // newest report first
          const e = r.earthquake; if (!e || !e.hypocenter) continue;
          const h = e.hypocenter;
          if (!(h.latitude > -90 && h.longitude > -180)) continue;
          const key = e.time + '|' + h.name; if (seen.has(key)) continue; seen.add(key);
          const mag = h.magnitude >= 0 ? h.magnitude : null;
          const depth = h.depth >= 0 ? h.depth : null;
          const sc = SHINDO[e.maxScale] || null;
          const ts = { None: '', Unknown: 'Tsunami: unknown', Checking: 'Tsunami: under assessment', NonEffective: 'Tsunami: slight sea-level change possible', Watch: 'Tsunami ADVISORY issued', Warning: 'Tsunami WARNING issued' }[e.domesticTsunami] || '';
          out.push({
            id: 'jma-eq-' + e.time.replace(/\D/g, '').slice(0, 14) + '-' + Math.round(h.latitude * 10) + Math.round(h.longitude * 10),
            type: 'earthquake', time: jst(e.time), lat: h.latitude, lon: h.longitude,
            title: (mag != null ? 'M' + mag.toFixed(1) + ' · ' : '') + (h.name || 'Earthquake'),
            place: h.name || '', mag, depth, intensity: sc,
            severity: quakeSeverity(mag, sc), source: 'JMA via P2PQuake',
            url: 'https://www.jma.go.jp/bosai/map.html#contents=earthquake_map',
            desc: [sc ? `Max seismic intensity (shindo) ${sc}` : '', depth != null ? `Depth ${depth} km` : '', ts].filter(Boolean).join('\n'),
          });
        }
        return out;
      },
    },
    {
      id: 'usgs', name: 'USGS earthquakes (M2.5+)', types: ['earthquake'],
      async fetch() {
        const start = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 19);
        const url = `https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&starttime=${start}` +
          `&minlatitude=${BBOX.minLat}&maxlatitude=${BBOX.maxLat}&minlongitude=${BBOX.minLon}&maxlongitude=${BBOX.maxLon}&minmagnitude=2.5&orderby=time&limit=1000`;
        const d = await getJSON(url);
        return d.features.map((f) => {
          const p = f.properties, [lon, lat, depth] = f.geometry.coordinates;
          return {
            id: 'usgs-' + f.id, type: 'earthquake', time: p.time, lat, lon,
            title: 'M' + (p.mag != null ? p.mag.toFixed(1) : '?') + ' · ' + (p.place || 'Earthquake'),
            place: p.place || '', mag: p.mag, depth: depth != null ? Math.round(depth) : null,
            severity: quakeSeverity(p.mag, null), source: 'USGS', url: p.url,
            desc: [p.tsunami ? 'Tsunami flag set by USGS' : '', p.alert ? 'PAGER alert: ' + p.alert : ''].filter(Boolean).join('\n'),
          };
        });
      },
    },
    {
      id: 'p2p-tsunami', name: 'JMA tsunami (P2PQuake)', types: ['tsunami'],
      async fetch() {
        // /v2/jma/tsunami keeps past bulletins; /v2/history only holds the last few days.
        return parseTsunami(await getJSON('https://api.p2pquake.net/v2/jma/tsunami?limit=10'));
      },
    },
    {
      id: 'jma-warn', name: 'JMA weather warnings', types: ['weather'],
      async fetch() {
        const d = await getJSON('https://www.jma.go.jp/bosai/warning/data/r8/map.json');
        const newest = (d || []).reduce((m, r) => Math.max(m, Date.parse(r.reportDatetime) || 0), 0);
        if (Date.now() - newest > JMA_STALE_MS) throw new Error('stale feed, newest bulletin ' + (newest ? new Date(newest).toISOString().slice(0, 10) : 'missing'));
        return parseJmaWarnings(d);
      },
    },
    {
      id: 'open-meteo', name: 'Severe conditions (Open-Meteo model)', types: ['weather'],
      async fetch() {
        const lats = PREFS.map((p) => p.c[1]).join(','), lons = PREFS.map((p) => p.c[0]).join(',');
        const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lats}&longitude=${lons}` +
          '&current=temperature_2m,precipitation,snowfall,wind_gusts_10m,weather_code&wind_speed_unit=ms&timezone=GMT');
        return parseOpenMeteo(Array.isArray(d) ? d : [d]);
      },
    },
    {
      id: 'gdacs', name: 'GDACS disasters (typhoon, volcano, flood)', types: ['typhoon', 'volcano', 'event'],
      async fetch() {
        const from = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
        const d = await getJSON(`https://www.gdacs.org/gdacsapi/api/events/geteventlist/SEARCH?eventlist=TC;VO;FL;WF;DR&fromDate=${from}`);
        return parseGdacs(d);
      },
    },
  ];

  // One bulletin per forecast office and bulletin type, each the latest of its kind, so the
  // active codes of a prefecture are everything currently issued or continued across them.
  function parseJmaWarnings(d) {
    const byPref = new Map();
    for (const rep of d || []) {
      const t = Date.parse(rep.reportDatetime) || 0, w = rep.warning || {};
      for (const it of [...(w.class10Items || []), ...(w.class20Items || [])]) {
        const pref = parseInt(String(it.areaCode).slice(0, 2), 10);
        if (!PREF_BY_ID.has(pref)) continue;
        const rec = byPref.get(pref) || { t: 0, codes: new Set() };
        rec.t = Math.max(rec.t, t);
        for (const k of it.kinds || []) if (k.code && k.status && !/解除|発表警報・注意報はなし/.test(k.status)) rec.codes.add(k.code);
        byPref.set(pref, rec);
      }
    }
    const out = [];
    for (const [pref, rec] of byPref) {
      const p = PREF_BY_ID.get(pref);
      const base = { group: 'wx:jma:' + pref, type: 'weather', lat: p.c[1], lon: p.c[0], pref, source: 'JMA', url: 'https://www.jma.go.jp/bosai/warning/' };
      if (!rec.codes.size) { // nothing in force: mark this prefecture's alert as lifted
        out.push(Object.assign({ id: 'jma-wx-' + pref + '-clear', ended: true, _clear: true, time: rec.t }, base));
        continue;
      }
      const items = [...rec.codes].sort().map((c) => JMA_WARN[c] || [`警報等 ${c}`, `Warning code ${c}`, 2]).sort((a, b) => b[2] - a[2]);
      const level = items[0][2], warns = items.filter((i) => i[2] >= 3);
      const head = warns.length ? warns : items; // name the warnings; advisories only if there are none
      out.push(Object.assign({
        id: 'jma-wx-' + pref + '-' + [...rec.codes].sort().join(''), time: rec.t,
        title: `${head[0][1]}${head.length > 1 ? ` +${head.length - 1}` : ''} · ${p.en}`, place: `${p.en} ${p.ja}`,
        severity: level >= 4 ? level : level === 3 ? (warns.length > 2 ? 4 : 3) : level,
        advisory: level < 3 || undefined,
        desc: items.map((i) => `${i[0]}  ${i[1]}`).join('\n'),
      }, base));
    }
    return out;
  }

  // Each JMA tsunami bulletin lists every area under a warning or advisory at that moment,
  // and a cancelled bulletin (no areas) lifts them all. So only the newest bulletin counts:
  // its areas become events, and every other area is marked as lifted.
  const TSUNAMI_GRADE = { MajorWarning: ['大津波警報', 'Major tsunami warning', 5], Warning: ['津波警報', 'Tsunami warning', 4], Watch: ['津波注意報', 'Tsunami advisory', 2], Unknown: ['津波情報', 'Tsunami info', 1] };
  function parseTsunami(d) {
    const issued = (r) => jst(r.issue && r.issue.time ? r.issue.time : r.time);
    const latest = (d || []).reduce((m, r) => (!m || issued(r) > issued(m) ? r : m), null);
    if (!latest) return []; // no bulletins at all: nothing to go on, change nothing
    const out = [], active = new Set();
    if (!latest.cancelled) {
      const t = issued(latest);
      for (const a of latest.areas || []) {
        if (active.has(a.name)) continue;
        const loc = placeLookup(a.name);
        if (!loc) { console.warn('Tsunami area has no location:', a.name); continue; }
        active.add(a.name);
        const g = TSUNAMI_GRADE[a.grade] || TSUNAMI_GRADE.Unknown;
        const hgt = a.maxHeight && a.maxHeight.description ? `Expected height: ${a.maxHeight.description}` : '';
        const arr = a.firstHeight && a.firstHeight.arrivalTime ? `First wave: ${a.firstHeight.arrivalTime}` : (a.immediate ? 'Arrival imminent' : '');
        out.push({
          id: 'jma-ts-' + a.name + '-' + t, group: 'ts:' + a.name, type: 'tsunami', time: t,
          lat: loc.lat, lon: loc.lon, pref: loc.pref,
          title: `${g[1]} · ${a.name}`, place: a.name, severity: g[2], source: 'JMA via P2PQuake',
          url: 'https://www.jma.go.jp/bosai/map.html#contents=tsunami', desc: [g[0], hgt, arr].filter(Boolean).join('\n'),
        });
      }
    }
    const names = new Set(Object.keys(TSUNAMI_AREAS));
    for (const r of d) for (const a of r.areas || []) names.add(a.name);
    for (const n of names) if (!active.has(n)) out.push({ _clear: true, group: 'ts:' + n });
    return out;
  }

  function parseOpenMeteo(arr) {
    const out = [];
    arr.forEach((loc, i) => {
      const p = PREFS[i]; const c = loc && loc.current; if (!p || !c) return;
      const t = Date.parse(c.time + 'Z');
      const hour = c.time.slice(0, 13);
      const add = (kind, title, sev, desc) => out.push({
        id: `om-${p.id}-${kind}-${hour}`, group: `wx:om:${p.id}:${kind}`, type: 'weather', time: t,
        lat: p.c[1], lon: p.c[0], pref: p.id, title: `${title} · ${p.en}`, place: `${p.en} ${p.ja}`, severity: sev,
        source: 'Open-Meteo (model)', url: 'https://open-meteo.com/', desc,
      });
      if (c.precipitation >= 10) add('rain', 'Heavy rain', c.precipitation >= 30 ? 4 : c.precipitation >= 20 ? 3 : 2, `Precipitation ${c.precipitation} mm (model, current interval)`);
      if (c.wind_gusts_10m >= 20) add('wind', 'Strong gusts', c.wind_gusts_10m >= 30 ? 4 : 3, `Wind gusts ${c.wind_gusts_10m} m/s`);
      if (c.snowfall >= 2) add('snow', 'Heavy snow', c.snowfall >= 5 ? 3 : 2, `Snowfall ${c.snowfall} cm`);
      if (c.weather_code >= 95) add('storm', 'Thunderstorm', c.weather_code >= 96 ? 3 : 2, `WMO weather code ${c.weather_code}`);
      if (c.temperature_2m >= 35) add('heat', 'Extreme heat', c.temperature_2m >= 38 ? 4 : 3, `Temperature ${c.temperature_2m} °C`);
    });
    return out;
  }

  function parseGdacs(d) {
    const TYPE = { TC: 'typhoon', VO: 'volcano', FL: 'event', WF: 'event', DR: 'event' };
    const LABEL = { TC: 'Tropical cyclone', VO: 'Volcanic activity', FL: 'Flood', WF: 'Wildfire', DR: 'Drought' };
    const SEV = { Green: 2, Orange: 4, Red: 5 };
    const out = [];
    for (const f of (d && d.features) || []) {
      const p = f.properties || {}; const g = f.geometry; if (!g || g.type !== 'Point') continue;
      const [lon, lat] = g.coordinates; if (!inBox(lat, lon)) continue;
      const type = TYPE[p.eventtype]; if (!type) continue;
      out.push({
        id: `gdacs-${p.eventtype}-${p.eventid}-${p.episodeid || 0}`, group: `gdacs:${p.eventtype}:${p.eventid}`,
        type, time: Date.parse(p.todate || p.fromdate), lat, lon,
        title: `${LABEL[p.eventtype]} · ${p.name || p.eventname || p.country || ''}`.trim(), place: p.country || '',
        severity: SEV[p.alertlevel] || 2, source: 'GDACS',
        url: (p.url && p.url.report) || 'https://www.gdacs.org/', desc: [p.description, p.alertlevel ? `Alert level: ${p.alertlevel}` : ''].filter(Boolean).join('\n'),
      });
    }
    return out;
  }

  window.Sources = { list: sources, placeLookup, prefCentre, quakeSeverity, parseTsunami, parseJmaWarnings, parseOpenMeteo, parseGdacs };
})();
