/* Japan Events Map — application controller. */
(function () {
  'use strict';

  /* ---------------- constants ---------------- */
  const TYPES = [
    { id: 'earthquake', name: 'Earthquakes', ja: '地震' },
    { id: 'tsunami', name: 'Tsunami', ja: '津波' },
    { id: 'weather', name: 'Weather', ja: '気象警報' },
    { id: 'typhoon', name: 'Typhoons', ja: '台風' },
    { id: 'volcano', name: 'Volcanoes', ja: '火山' },
    { id: 'event', name: 'Major events', ja: '主要イベント' },
  ];
  const TYPE_IDS = TYPES.map((t) => t.id);
  const RANGES = { '1h': 1, '3h': 3, '6h': 6, '12h': 12, '24h': 24, '48h': 48, '72h': 72, all: Infinity };
  const RANGE_LABEL = { '1h': 'Last hour', '3h': 'Last 3 hours', '6h': 'Last 6 hours', '12h': 'Last 12 hours', '24h': 'Last 24 hours', '48h': 'Last 48 hours', '72h': 'Last 72 hours', all: 'All stored events' };
  const KEEP_DAYS = 35;
  const REFRESH_MS = 2 * 60 * 1000;
  const LS_EVENTS = 'jem.events.v1', LS_PREFS = 'jem.prefs.v1', LS_META = 'jem.meta.v1';

  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const css = getComputedStyle(document.documentElement);
  const COLOR = Object.fromEntries(TYPE_IDS.map((t) => [t, css.getPropertyValue('--c-' + t).trim()]));

  /* ---------------- state ---------------- */
  const prefs = Object.assign({ range: '24h', types: Object.fromEntries(TYPE_IDS.map((t) => [t, true])), sort: 'time', advisories: true }, readLS(LS_PREFS, {}));
  const meta = Object.assign({ lastUpdated: 0 }, readLS(LS_META, {}));
  const state = { events: new Map(), selected: null, query: '', addMode: false, pending: null, status: {} };

  function readLS(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } }
  function writeLS(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); }
    catch (e) { toast('Local storage is full — older events were not saved', true); }
  }
  function save() {
    writeLS(LS_EVENTS, [...state.events.values()]);
  }
  const savePrefs = () => writeLS(LS_PREFS, prefs);

  /* ---------------- Japan region ---------------- */
  const REGION = (window.JAPAN_REGION && window.JAPAN_REGION.ring) || null;
  function inRegion(lon, lat) { // ray-casting point-in-polygon
    if (!REGION) return true;
    let inside = false;
    for (let i = 0, j = REGION.length - 1; i < REGION.length; j = i++) {
      const [xi, yi] = REGION[i], [xj, yj] = REGION[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  /* ---------------- data merging ---------------- */
  function normalise(e) {
    if (!e || typeof e !== 'object') return null;
    const lat = +e.lat, lon = +e.lon;
    let time = typeof e.time === 'number' ? e.time : Date.parse(e.time);
    if (!isFinite(lat) || !isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || !Number.isFinite(new Date(time).getTime())) return null;
    if (!inRegion(lon, lat)) return null; // only issues within the Japan region are kept
    const type = TYPE_IDS.includes(e.type) ? e.type : 'event';
    const out = Object.assign({}, e, {
      id: String(e.id || `import-${type}-${time}-${lat.toFixed(3)}-${lon.toFixed(3)}`),
      type, lat, lon, time,
      title: String(e.title || type).slice(0, 200),
      severity: Math.max(1, Math.min(5, Math.round(+e.severity || 2))),
    });
    if (out.mag != null) out.mag = +out.mag;
    return out;
  }

  const isJmaQuake = (e) => e.type === 'earthquake' && /^jma-/.test(e.id);
  const isUsgs = (e) => e.type === 'earthquake' && /^usgs-/.test(e.id);
  const sameQuake = (a, b) => Math.abs(a.time - b.time) < 90e3 && Math.abs(a.lat - b.lat) < 1.5 && Math.abs(a.lon - b.lon) < 1.5;

  /** merge incoming events; returns number of new events */
  function merge(list) {
    let added = 0;
    const groups = new Map();
    for (const e of state.events.values()) if (e.group) {
      const g = groups.get(e.group); if (!g || g.time < e.time) groups.set(e.group, e);
    }
    for (const raw of list) {
      if (raw && raw._clear) { // a source says this group is no longer active
        for (const e of state.events.values()) if (e.group === raw.group && !e.ended) { e.ended = true; e.endedAt = Date.now(); }
        continue;
      }
      const e = normalise(raw); if (!e) continue;
      if (isUsgs(e)) {
        let dup = false;
        for (const x of state.events.values()) if (isJmaQuake(x) && sameQuake(x, e)) { dup = true; break; }
        if (dup) continue;
      }
      if (isJmaQuake(e)) for (const x of [...state.events.values()]) if (isUsgs(x) && sameQuake(x, e)) state.events.delete(x.id);
      if (e.group) {
        const prev = groups.get(e.group);
        if (prev && prev.id !== e.id && Math.abs(prev.time - e.time) < 48 * 36e5) {
          if (prev.time > e.time) continue; // older bulletin
          state.events.delete(prev.id);
        }
        groups.set(e.group, e);
      }
      if (!state.events.has(e.id)) added++;
      state.events.set(e.id, e);
    }
    return added;
  }

  function prune() {
    const cutoff = Date.now() - KEEP_DAYS * 864e5;
    for (const [id, e] of state.events) if (e.time < cutoff && e.source !== 'Manual') state.events.delete(id);
  }

  /* ---------------- fetching ---------------- */
  let fetching = false;
  async function refresh(manual) {
    if (fetching) return;
    if (!navigator.onLine) { if (manual) toast('You are offline — showing stored events'); renderSources(); return; }
    fetching = true;
    $('#btn-refresh').classList.add('spinning');
    const results = await Promise.allSettled(Sources.list.map(async (src) => {
      state.status[src.id] = { state: 'busy' }; renderSources();
      try {
        const evs = await src.fetch();
        const n = merge(evs);
        state.status[src.id] = { state: 'ok', msg: `${evs.filter((e) => !e._clear).length} items`, at: Date.now() };
        return n;
      } catch (err) {
        state.status[src.id] = { state: 'err', msg: err.message || 'failed', at: Date.now() };
        throw err;
      } finally { renderSources(); }
    }));
    const okCount = results.filter((r) => r.status === 'fulfilled').length;
    const added = results.reduce((s, r) => s + (r.status === 'fulfilled' ? r.value : 0), 0);
    if (okCount) { meta.lastUpdated = Date.now(); writeLS(LS_META, meta); }
    prune(); save(); render();
    $('#btn-refresh').classList.remove('spinning');
    fetching = false;
    if (manual) toast(okCount ? `Updated · ${added} new event${added === 1 ? '' : 's'}` : 'All sources failed — showing stored events', !okCount);
  }

  /* ---------------- formatting ---------------- */
  const fmtJST = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtJSTshort = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hour12: false });
  const fmtJSTday = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tokyo', month: 'short', day: 'numeric' });
  function rel(t) {
    const d = Date.now() - t, a = Math.abs(d), fut = d < 0;
    const s = a < 60e3 ? 'just now' : a < 36e5 ? Math.round(a / 60e3) + 'm' : a < 864e5 ? Math.round(a / 36e5) + 'h' : Math.round(a / 864e5) + 'd';
    return s === 'just now' ? s : fut ? 'in ' + s : s + ' ago';
  }
  const typeOf = (id) => TYPES.find((t) => t.id === id);
  function badge(e) {
    if (e.type === 'earthquake') return e.intensity ? '震' + e.intensity : e.mag != null ? 'M' + e.mag.toFixed(1) : '';
    if (e.ended) return 'Lifted';
    return 'S' + e.severity;
  }

  /* ---------------- filtering ---------------- */
  function inRange(e, now) {
    const h = RANGES[prefs.range];
    return h === Infinity || (now - e.time <= h * 36e5 && e.time <= now + 6 * 36e5);
  }
  function matches(e) {
    if (!state.query) return true;
    const q = state.query;
    return [e.title, e.place, e.source, e.desc, e.intensity && 'shindo ' + e.intensity].some((v) => v && String(v).toLowerCase().includes(q));
  }
  const shown = (e) => prefs.advisories || !e.advisory; // JMA advisory-only weather alerts can be hidden
  function visibleEvents() {
    const now = Date.now();
    return [...state.events.values()].filter((e) => prefs.types[e.type] && shown(e) && inRange(e, now) && matches(e));
  }

  /* ---------------- map ---------------- */
  const map = new JapanMap($('#map'), window.JAPAN_PREFS, {
    countries: window.WORLD_COUNTRIES || [],
    region: window.JAPAN_REGION || null,
    padBottom: () => ($('#timeline').offsetHeight || 0) + 16,
    onClick: ({ id, lon, lat }) => {
      if (state.addMode) {
        const L = ((lon + 180) % 360 + 360) % 360 - 180;
        if (!inRegion(L, lat)) return toast('That point is outside the Japan region (dashed line)', true);
        return openAdd(L, lat);
      }
      if (id) select(id, false);
      else { select(null); closeMobileSidebar(); }
    },
    onHover: (e) => {
      const tip = $('#tooltip');
      if (!e) { tip.hidden = true; return; }
      const mk = e.target.closest && e.target.closest('.mk');
      const pref = !mk && e.target.closest && e.target.closest('[data-pref]');
      const country = !mk && !pref && e.target.closest && e.target.closest('[data-country]');
      let html = '';
      if (mk) {
        const ev = state.events.get(mk.dataset.id);
        if (ev) html = `<b>${esc(ev.title)}</b><span>${esc(fmtJST.format(ev.time))} JST · ${rel(ev.time)}</span>`;
      } else if (pref) {
        const p = window.JAPAN_PREFS.find((x) => x.id === +pref.dataset.pref);
        const n = visibleEvents().filter((x) => x.pref === p.id).length;
        html = `<b>${esc(p.en)} · ${esc(p.ja)}</b>${n ? `<span>${n} regional alert${n > 1 ? 's' : ''}</span>` : ''}`;
      } else if (country) {
        const r = $('#map').getBoundingClientRect();
        const [lon, lat] = map.toLonLat(e.clientX - r.left, e.clientY - r.top);
        html = `<b>${esc(country.dataset.country)}</b><span>${inRegion(((lon + 180) % 360 + 360) % 360 - 180, lat) ? 'Inside Japan region' : 'Outside Japan region · events not shown'}</span>`;
      }
      if (!html) { tip.hidden = true; return; }
      tip.innerHTML = html; tip.hidden = false;
      const r = $('#stage').getBoundingClientRect();
      let x = e.clientX - r.left + 14, y = e.clientY - r.top + 14;
      if (x + tip.offsetWidth > r.width - 8) x = e.clientX - r.left - tip.offsetWidth - 10;
      if (y + tip.offsetHeight > r.height - 8) y = e.clientY - r.top - tip.offsetHeight - 10;
      tip.style.left = x + 'px'; tip.style.top = y + 'px';
    },
  });

  /* ---------------- rendering ---------------- */
  function render() {
    const now = Date.now();
    const rangeEvents = [...state.events.values()].filter((e) => shown(e) && inRange(e, now) && matches(e));
    const visible = rangeEvents.filter((e) => prefs.types[e.type]);
    renderTypes(rangeEvents);
    renderList(visible);
    renderMap(visible, now);
    renderStats(visible);
    renderTimeline(visible, now);
    renderDetail();
    renderStatus();
  }

  function renderTypes(rangeEvents) {
    const counts = Object.fromEntries(TYPE_IDS.map((t) => [t, 0]));
    const active = Object.fromEntries(TYPE_IDS.map((t) => [t, 0]));
    for (const e of rangeEvents) { counts[e.type]++; if (e.severity >= 3 && !e.ended) active[e.type]++; }
    const max = Math.max(1, ...Object.values(counts));
    $('#types').innerHTML = TYPES.map((t) => `
      <button class="type ${prefs.types[t.id] ? '' : 'off'}" data-type="${t.id}" style="--c:${COLOR[t.id]}" title="Toggle ${t.name} (Shift+click: show only this)">
        <span class="ico"><svg><use href="#i-${t.id}"/></svg></span>
        <span class="meta"><span class="name">${t.name}</span><span class="sub">${t.ja}${active[t.id] ? ` · ${active[t.id]} significant` : ''}</span></span>
        <span class="count">${counts[t.id]}</span>
        <span class="bar" style="width:${(counts[t.id] / max) * 100}%"></span>
      </button>`).join('');
  }

  function renderList(visible) {
    const list = visible.slice().sort(prefs.sort === 'severity'
      ? (a, b) => b.severity - a.severity || (b.mag || 0) - (a.mag || 0) || b.time - a.time
      : (a, b) => b.time - a.time);
    $('#list-count').textContent = list.length;
    if (!list.length) {
      const hasAny = state.events.size > 0;
      $('#list').innerHTML = `<div class="empty"><b>${hasAny ? 'No events in this window' : 'No events stored yet'}</b>${hasAny ? 'Try a longer timeline or enable more types.' : navigator.onLine ? 'Fetching live data…' : 'You are offline. Import a file, run tools/ingest.py, or load demo data.'}</div>`;
      return;
    }
    const LIMIT = 400;
    $('#list').innerHTML = list.slice(0, LIMIT).map((e) => `
      <div class="item ${e.id === state.selected ? 'sel' : ''} ${e.ended ? 'ended' : ''}" data-id="${esc(e.id)}" style="--c:${COLOR[e.type]}">
        <span class="rail"></span>
        <div style="min-width:0">
          <div class="t">${esc(e.title)}</div>
          <div class="s"><span>${rel(e.time)}</span>·<span>${esc(fmtJSTshort.format(e.time))} JST</span>·<span>${esc(e.source || '')}</span></div>
        </div>
        <span class="badge">${esc(badge(e))}</span>
      </div>`).join('') + (list.length > LIMIT ? `<div class="empty">Showing ${LIMIT} of ${list.length}. Narrow the timeline or search.</div>` : '');
  }

  function renderMap(visible, now) {
    const span = RANGES[prefs.range] === Infinity ? 7 * 864e5 : RANGES[prefs.range] * 36e5;
    const markers = visible.map((e) => {
      const age = Math.max(0, now - e.time);
      const fresh = Math.max(0, 1 - age / span);
      if (e.type === 'earthquake') {
        const m = e.mag != null ? e.mag : 2 + e.severity * 0.8;
        return { id: e.id, lon: e.lon, lat: e.lat, type: e.type, color: COLOR[e.type], shape: 'dot', r: 3 + Math.max(0, m - 2) * 3.4, pulse: age < 36e5, opacity: 0.25 + 0.5 * fresh };
      }
      return { id: e.id, lon: e.lon, lat: e.lat, type: e.type, color: COLOR[e.type], shape: 'badge', scale: 0.8 + e.severity * 0.08, pulse: !e.ended && age < 36e5 && e.severity >= 3, ended: e.ended };
    });
    map.setMarkers(markers, state.selected);
    // tint prefectures under active regional alerts
    const tints = new Map();
    for (const e of visible) {
      if (!e.pref || e.ended || (e.type !== 'weather' && e.type !== 'tsunami')) continue;
      const cur = tints.get(e.pref);
      const lvl = 10 + e.severity * 7 + (e.type === 'tsunami' ? 6 : 0);
      if (!cur || cur.level < lvl) tints.set(e.pref, { color: COLOR[e.type], level: lvl });
    }
    map.setPrefTints(tints);
  }

  function renderStats(visible) {
    const quakes = visible.filter((e) => e.type === 'earthquake');
    const maxMag = quakes.reduce((m, e) => (e.mag != null && e.mag > m ? e.mag : m), -Infinity);
    const order = ['1', '2', '3', '4', '5-', '5+', '6-', '6+', '7'];
    const maxSh = quakes.reduce((m, e) => (e.intensity && order.indexOf(e.intensity) > order.indexOf(m) ? e.intensity : m), '');
    const alerts = visible.filter((e) => e.type !== 'earthquake' && !e.ended && e.severity >= 3).length;
    $('#stats').innerHTML = `
      <div><b>${visible.length}</b><span>events</span></div>
      <div><b>${quakes.length}</b><span>quakes</span></div>
      <div><b>${isFinite(maxMag) ? 'M' + maxMag.toFixed(1) : '—'}</b><span>largest</span></div>
      <div><b>${maxSh ? '震度' + maxSh : '—'}</b><span>max shindo</span></div>
      <div><b>${alerts}</b><span>active alerts</span></div>`;
  }

  function renderTimeline(visible, now) {
    const svg = $('#tl-svg');
    const W = svg.clientWidth || 600, H = svg.clientHeight || 60;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    let span = RANGES[prefs.range] * 36e5;
    if (span === Infinity) {
      const min = visible.reduce((m, e) => Math.min(m, e.time), now - 72 * 36e5);
      span = Math.max(36e5, now - min);
    }
    const start = now - span;
    const N = Math.max(24, Math.min(96, Math.floor(W / 9)));
    const bw = span / N;
    const bins = Array.from({ length: N }, () => Object.fromEntries(TYPE_IDS.map((t) => [t, 0])));
    for (const e of visible) {
      const i = Math.floor((e.time - start) / bw);
      if (i >= 0 && i < N) bins[i][e.type]++;
      else if (i === N) bins[N - 1][e.type]++;
    }
    const totals = bins.map((b) => TYPE_IDS.reduce((s, t) => s + b[t], 0));
    const max = Math.max(1, ...totals);
    const colW = W / N, gap = Math.min(2, colW * 0.25);
    let out = `<line class="base" x1="0" x2="${W}" y1="${H - 0.5}" y2="${H - 0.5}"/>`;
    bins.forEach((b, i) => {
      let y = H - 1;
      for (const t of TYPE_IDS) {
        if (!b[t]) continue;
        const h = Math.max(2, (b[t] / max) * (H - 6));
        y -= h;
        out += `<rect class="bar" x="${(i * colW + gap / 2).toFixed(1)}" y="${y.toFixed(1)}" width="${(colW - gap).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${COLOR[t]}"/>`;
      }
      const t0 = start + i * bw;
      const label = `${fmtJST.format(t0)}–${fmtJSTshort.format(t0 + bw)} JST · ${totals[i]} event${totals[i] === 1 ? '' : 's'}` +
        TYPE_IDS.filter((t) => b[t]).map((t) => `\n  ${typeOf(t).name}: ${b[t]}`).join('');
      out += `<rect class="hit" x="${(i * colW).toFixed(1)}" y="0" width="${colW.toFixed(1)}" height="${H}"><title>${esc(label)}</title></rect>`;
    });
    out += `<line class="now" x1="${W - 0.75}" x2="${W - 0.75}" y1="0" y2="${H}"/>`;
    svg.innerHTML = out;
    const ticks = 5, multiDay = span > 24 * 36e5;
    $('#tl-axis').innerHTML = Array.from({ length: ticks }, (_, i) => {
      const t = start + (span * i) / (ticks - 1);
      const txt = i === ticks - 1 ? 'Now' : (multiDay ? fmtJSTday.format(t) + ' ' : '') + fmtJSTshort.format(t);
      return `<span style="left:${(i / (ticks - 1)) * 100}%">${esc(txt)}</span>`;
    }).join('');
    $('#tl-range').textContent = `${RANGE_LABEL[prefs.range]} · times in JST`;
  }

  function renderDetail() {
    const box = $('#detail');
    const e = state.selected && state.events.get(state.selected);
    if (!e) { box.hidden = true; return; }
    const t = typeOf(e.type);
    const kv = [];
    if (e.mag != null) kv.push(['Magnitude', 'M' + e.mag.toFixed(1)]);
    if (e.intensity) kv.push(['Shindo', e.intensity]);
    if (e.depth != null) kv.push(['Depth', e.depth + ' km']);
    if (!kv.length || e.type !== 'earthquake') kv.push(['Severity', `<div class="sev">${[1, 2, 3, 4, 5].map((i) => `<i class="${i <= e.severity ? 'on' : ''}"></i>`).join('')}</div>`]);
    kv.push(['Position', `${e.lat.toFixed(2)}, ${e.lon.toFixed(2)}`]);
    box.style.setProperty('--c', COLOR[e.type]);
    box.innerHTML = `
      <div class="d-top">
        <span class="chip" style="--c:${COLOR[e.type]}"><svg><use href="#i-${e.type}"/></svg>${t.name}</span>
        ${e.ended ? '<span class="chip muted">Lifted</span>' : ''}
        <button class="icon-btn x" id="detail-close" title="Close (Esc)"><svg><use href="#i-close"/></svg></button>
      </div>
      <h3>${esc(e.title)}</h3>
      <div class="when">${esc(fmtJST.format(e.time))} JST · ${rel(e.time)}${e.place && !e.title.includes(e.place) ? ' · ' + esc(e.place) : ''}</div>
      <div class="kv">${kv.map(([k, v]) => `<div><span>${k}</span><b>${k === 'Severity' ? v : esc(v)}</b></div>`).join('')}</div>
      ${e.desc ? `<p class="desc">${esc(e.desc)}</p>` : ''}
      <div class="src">
        <span>Source: ${esc(e.source || 'unknown')}</span>
        ${e.url && /^https?:\/\//.test(e.url) ? `<a href="${esc(e.url)}" target="_blank" rel="noopener">Details ↗</a>` : ''}
        ${e.source === 'Manual' || /^(import|demo)-/.test(e.id) ? `<button class="link danger" id="detail-del">Delete</button>` : ''}
      </div>`;
    box.hidden = false;
    // keep the latest event's style colours on severity bars
    box.querySelectorAll('.sev').forEach((s) => s.style.setProperty('--c', COLOR[e.type]));
  }

  function renderStatus() {
    const net = $('#net-status');
    net.classList.toggle('off', !navigator.onLine);
    net.querySelector('b').textContent = navigator.onLine ? 'Online' : 'Offline';
    $('#last-updated').textContent = meta.lastUpdated ? 'Updated ' + rel(meta.lastUpdated) : window.SEED_UPDATED ? 'Snapshot ' + rel(Date.parse(window.SEED_UPDATED)) : 'Never updated';
  }

  function renderSources() {
    const st = state.status;
    const html = Sources.list.map((s) => {
      const x = st[s.id] || { state: 'idle', msg: navigator.onLine ? 'waiting' : 'offline' };
      return `<li class="${x.state}"><i></i><span>${esc(s.name)}</span><em title="${esc(x.msg || '')}">${esc(x.msg || '')}</em></li>`;
    }).join('') + (window.SEED_UPDATED ? `<li class="ok"><i></i><span>Offline snapshot (data/events.js)</span><em>${esc(rel(Date.parse(window.SEED_UPDATED)))}</em></li>` : '');
    $('#sources').innerHTML = html;
    const ok = Object.values(st).filter((x) => x.state === 'ok').length;
    $('#src-summary').textContent = Object.keys(st).length ? `· ${ok}/${Sources.list.length} live` : '';
  }

  /* ---------------- selection & UI ---------------- */
  function select(id, fly) {
    state.selected = id;
    const e = id && state.events.get(id);
    if (e && fly) map.flyTo(e.lon, e.lat, 2.5);
    render();
    if (id) {
      const row = document.querySelector(`.item[data-id="${CSS.escape(id)}"]`);
      row && row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }

  function setRange(r) {
    prefs.range = r; savePrefs();
    document.querySelectorAll('#range button').forEach((b) => b.classList.toggle('active', b.dataset.range === r));
    $('#range-label').textContent = RANGE_LABEL[r];
    positionThumb();
    render();
  }
  function positionThumb() {
    const seg = $('#range');
    let th = seg.querySelector('.thumb');
    if (!th) { th = document.createElement('span'); th.className = 'thumb'; seg.prepend(th); }
    const b = seg.querySelector('button.active');
    if (b) { th.style.left = b.offsetLeft + 'px'; th.style.width = b.offsetWidth + 'px'; }
  }

  function toast(msg, err) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.textContent = msg;
    $('#toasts').appendChild(t);
    setTimeout(() => { t.style.transition = 'opacity .3s'; t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 3200);
  }

  function setTheme(t) {
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('jem.theme', t);
    document.querySelector('meta[name="theme-color"]').content = t === 'dark' ? '#0a0e16' : '#eef2f7';
  }

  const isMobile = () => matchMedia('(max-width: 860px)').matches;
  function closeMobileSidebar() { if (isMobile()) $('#app').classList.remove('open'); }

  /* ---------------- add / import / export ---------------- */
  function setAddMode(on) {
    state.addMode = on;
    $('#map').classList.toggle('adding', on);
    $('#add-hint').hidden = !on;
    $('#btn-add').classList.toggle('active', on);
    if (on) closeMobileSidebar();
  }
  function openAdd(lon, lat) {
    state.pending = { lon, lat };
    const f = $('#form-add');
    f.reset();
    const d = new Date(Date.now() - new Date().getTimezoneOffset() * 6e4);
    f.time.value = d.toISOString().slice(0, 16);
    f.type.value = 'event';
    $('#add-coords').textContent = `${lat.toFixed(4)}°N, ${lon.toFixed(4)}°E`;
    $('#dlg-add').showModal();
    setTimeout(() => f.title.focus(), 30);
  }
  $('#add-type').innerHTML = TYPES.map((t) => `<option value="${t.id}">${t.name}</option>`).join('');
  $('#dlg-add').addEventListener('close', () => {
    const dlg = $('#dlg-add');
    setAddMode(false);
    if (dlg.returnValue !== 'ok' || !state.pending) return;
    const f = $('#form-add');
    const near = nearestPref(state.pending.lon, state.pending.lat);
    const e = {
      id: 'manual-' + Date.now().toString(36), type: f.type.value, title: f.title.value.trim(),
      time: new Date(f.time.value).getTime(), lat: state.pending.lat, lon: state.pending.lon,
      severity: +f.severity.value, desc: f.desc.value.trim(), source: 'Manual', place: near ? `${near.en} ${near.ja}` : '',
    };
    merge([e]); save(); select(e.id, false);
    toast('Event added');
    state.pending = null;
  });
  function nearestPref(lon, lat) {
    let best = null, bd = Infinity;
    for (const p of window.JAPAN_PREFS) { const d = (p.c[0] - lon) ** 2 + (p.c[1] - lat) ** 2; if (d < bd) { bd = d; best = p; } }
    return bd < 4 ? best : null;
  }

  function parseCSV(text) {
    const rows = []; let row = [], cur = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cur); cur = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cur); rows.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur); rows.push(row); }
    const head = (rows.shift() || []).map((h) => h.trim().toLowerCase());
    const alias = { latitude: 'lat', longitude: 'lon', lng: 'lon', description: 'desc', date: 'time', datetime: 'time', name: 'title', category: 'type' };
    return rows.filter((r) => r.some((v) => v.trim())).map((r) => {
      const o = {}; head.forEach((h, i) => { o[alias[h] || h] = (r[i] || '').trim(); });
      if (o.time && /^\d+$/.test(o.time)) o.time = +o.time;
      return o;
    });
  }
  function fromAny(obj) {
    if (Array.isArray(obj)) return obj;
    if (obj && Array.isArray(obj.events)) return obj.events;
    if (obj && obj.type === 'FeatureCollection') {
      return obj.features.filter((f) => f.geometry && f.geometry.type === 'Point').map((f) => {
        const p = f.properties || {};
        return Object.assign({}, p, { lon: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], desc: p.desc || p.description, title: p.title || p.name, time: p.time || p.date });
      });
    }
    return [];
  }
  async function importFiles(files) {
    let total = 0, bad = 0, skippedOutside = 0;
    for (const file of files) {
      try {
        const text = await file.text();
        const items = /\.csv$/i.test(file.name) || file.type === 'text/csv' ? parseCSV(text) : fromAny(JSON.parse(text));
        let outside = 0;
        const valid = items.map((x) => {
          if (!x || typeof x !== 'object') return null;
          const lt = +x.lat, ln = +x.lon;
          if (isFinite(lt) && isFinite(ln) && !inRegion(ln, lt)) { outside++; return null; }
          const n = normalise(Object.assign({ source: 'Import: ' + file.name }, x));
          if (n && !x.id) n.id = 'import-' + n.id.replace(/^import-/, '');
          return n;
        }).filter(Boolean);
        bad += items.length - valid.length - outside;
        skippedOutside += outside;
        total += merge(valid);
      } catch (e) { toast(`Could not read ${file.name}: ${e.message}`, true); }
    }
    save(); render();
    toast(`Imported ${total} event${total === 1 ? '' : 's'}${bad ? ` · ${bad} skipped (missing lat/lon/time)` : ''}${skippedOutside ? ` · ${skippedOutside} outside Japan region` : ''}`);
  }
  function exportEvents() {
    const data = JSON.stringify({ exported: new Date().toISOString(), events: [...state.events.values()] }, null, 1);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([data], { type: 'application/json' }));
    a.download = `japan-events-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  /* Clearly-labelled sample data so the UI can be explored offline. */
  function loadDemo() {
    const now = Date.now(), P = window.JAPAN_PREFS;
    let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const ev = [];
    const zones = [[38.3, 142.4], [36.1, 141.0], [35.0, 139.8], [33.0, 135.5], [31.5, 131.8], [42.5, 143.5], [37.2, 137.2], [24.8, 125.3], [32.7, 130.7]];
    for (let i = 0; i < 46; i++) {
      const z = zones[Math.floor(rnd() * zones.length)];
      const mag = +(2.6 + Math.pow(rnd(), 2.4) * 4.4).toFixed(1);
      const t = now - Math.pow(rnd(), 1.3) * 80 * 36e5;
      const sh = mag > 6 ? '5+' : mag > 5.2 ? '4' : mag > 4.3 ? '3' : mag > 3.4 ? '2' : '1';
      ev.push({ id: 'demo-eq-' + i, type: 'earthquake', time: t, lat: z[0] + (rnd() - 0.5) * 1.6, lon: z[1] + (rnd() - 0.5) * 1.6, mag, depth: Math.round(10 + rnd() * 90), intensity: sh, severity: Sources.quakeSeverity(mag, sh), title: `[Demo] M${mag.toFixed(1)} sample earthquake`, source: 'Demo (sample data)', desc: 'Generated sample — not a real event.' });
    }
    [[1, 'Heavy snow warning', 3], [15, 'Heavy snow warning', 3], [17, 'High wave warning', 3], [46, 'Heavy rain warning +2', 4], [39, 'Storm warning', 3]].forEach(([id, w, s], i) => {
      const p = P.find((x) => x.id === id);
      ev.push({ id: 'demo-wx-' + i, type: 'weather', pref: id, group: 'demo-wx-' + id, time: now - rnd() * 20 * 36e5, lat: p.c[1], lon: p.c[0], severity: s, title: `[Demo] ${w} · ${p.en}`, source: 'Demo (sample data)', desc: 'Generated sample — not a real warning.' });
    });
    ev.push({ id: 'demo-ts-0', type: 'tsunami', pref: 3, time: now - 5 * 36e5, lat: 39.6, lon: 141.95, severity: 2, title: '[Demo] Tsunami advisory · Iwate coast', source: 'Demo (sample data)', desc: 'Generated sample — not a real advisory.' });
    ev.push({ id: 'demo-ty-0', type: 'typhoon', time: now - 2 * 36e5, lat: 27.5, lon: 133.0, severity: 4, title: '[Demo] Typhoon (sample) moving north', source: 'Demo (sample data)', desc: 'Generated sample — not a real typhoon.' });
    ev.push({ id: 'demo-vo-0', type: 'volcano', time: now - 30 * 36e5, lat: 31.59, lon: 130.66, severity: 3, title: '[Demo] Eruption alert level 3 (sample)', source: 'Demo (sample data)', desc: 'Generated sample — not a real alert.' });
    ev.push({ id: 'demo-ev-0', type: 'event', time: now - 0.5 * 36e5, lat: 35.68, lon: 139.76, severity: 2, title: '[Demo] Rail disruption (sample)', source: 'Demo (sample data)', desc: 'Generated sample — not a real event.' });
    ev.push({ id: 'demo-ev-1', type: 'event', time: now - 9 * 36e5, lat: 34.69, lon: 135.5, severity: 3, title: '[Demo] Large public gathering (sample)', source: 'Demo (sample data)', desc: 'Generated sample — not a real event.' });
    merge(ev); save(); render();
    toast('Demo data loaded — all items are labelled [Demo]');
  }
  function removeDemo() {
    for (const id of [...state.events.keys()]) if (id.startsWith('demo-')) state.events.delete(id);
    save(); render(); toast('Demo data removed');
  }

  /* ---------------- wiring ---------------- */
  $('#range').addEventListener('click', (e) => { const b = e.target.closest('button[data-range]'); if (b) setRange(b.dataset.range); });
  $('#types').addEventListener('click', (e) => {
    const b = e.target.closest('.type'); if (!b) return;
    const t = b.dataset.type;
    if (e.shiftKey || e.metaKey || e.ctrlKey) TYPE_IDS.forEach((x) => (prefs.types[x] = x === t));
    else prefs.types[t] = !prefs.types[t];
    savePrefs(); render();
  });
  $('#types-all').addEventListener('click', () => { TYPE_IDS.forEach((x) => (prefs.types[x] = true)); savePrefs(); render(); });
  $('#show-advisories').checked = prefs.advisories;
  $('#show-advisories').addEventListener('change', (e) => { prefs.advisories = e.target.checked; savePrefs(); render(); });
  $('#list').addEventListener('click', (e) => { const it = e.target.closest('.item'); if (it) { select(it.dataset.id, true); closeMobileSidebar(); } });
  let qTimer = 0;
  $('#search').addEventListener('input', (e) => { clearTimeout(qTimer); qTimer = setTimeout(() => { state.query = e.target.value.trim().toLowerCase(); render(); }, 120); });
  $('#sort').value = prefs.sort;
  $('#sort').addEventListener('change', (e) => { prefs.sort = e.target.value; savePrefs(); render(); });
  $('#detail').addEventListener('click', (e) => {
    if (e.target.closest('#detail-close')) select(null);
    if (e.target.closest('#detail-del')) { state.events.delete(state.selected); save(); select(null); toast('Event deleted'); }
  });
  $('#btn-refresh').addEventListener('click', () => refresh(true));
  $('#btn-theme').addEventListener('click', () => setTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
  $('#btn-menu').addEventListener('click', () => {
    if (isMobile()) $('#app').classList.toggle('open'); else $('#app').classList.toggle('collapsed');
    setTimeout(positionThumb, 360);
  });
  $('#zoom-in').addEventListener('click', () => map.zoomBy(1.6));
  $('#zoom-out').addEventListener('click', () => map.zoomBy(1 / 1.6));
  $('#zoom-reset').addEventListener('click', () => map.home());
  $('#zoom-world').addEventListener('click', () => map.showWorld());
  $('#btn-add').addEventListener('click', () => setAddMode(!state.addMode));
  $('#btn-import').addEventListener('click', () => $('#file').click());
  $('#file').addEventListener('change', (e) => { if (e.target.files.length) importFiles([...e.target.files]); e.target.value = ''; });
  $('#btn-export').addEventListener('click', exportEvents);
  $('#btn-demo').addEventListener('click', loadDemo);
  $('#btn-clear-demo').addEventListener('click', removeDemo);
  $('#btn-clear').addEventListener('click', () => {
    if (!confirm('Remove all stored events from this browser? (Your offline snapshot file is not affected.)')) return;
    state.events.clear(); state.selected = null; save(); render(); toast('All stored events cleared');
  });

  const stage = $('#stage');
  stage.addEventListener('dragover', (e) => { e.preventDefault(); stage.classList.add('drop'); });
  stage.addEventListener('dragleave', (e) => { if (e.target === stage || !stage.contains(e.relatedTarget)) stage.classList.remove('drop'); });
  stage.addEventListener('drop', (e) => { e.preventDefault(); stage.classList.remove('drop'); if (e.dataTransfer.files.length) importFiles([...e.dataTransfer.files]); });

  document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) {
      if (e.key === 'Escape' && e.target.id === 'search') e.target.blur();
      return;
    }
    const keys = Object.keys(RANGES);
    if (e.key >= '1' && e.key <= '8') setRange(keys[+e.key - 1]);
    else if (e.key === 'Escape') { if (state.addMode) setAddMode(false); else select(null); }
    else if (e.key === 'r') refresh(true);
    else if (e.key === 't') $('#btn-theme').click();
    else if (e.key === '+' || e.key === '=') map.zoomBy(1.6);
    else if (e.key === '-') map.zoomBy(1 / 1.6);
    else if (e.key === '0') map.home();
    else if (e.key === 'w') map.showWorld();
    else if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
  });

  window.addEventListener('online', () => { renderStatus(); renderSources(); toast('Back online — refreshing'); refresh(); });
  window.addEventListener('offline', () => { renderStatus(); renderSources(); toast('Offline — using stored data'); });
  window.addEventListener('resize', () => { positionThumb(); renderTimeline(visibleEvents(), Date.now()); });
  window.addEventListener('storage', (e) => { if (e.key === LS_EVENTS) { load(); render(); } });

  /* ---------------- boot ---------------- */
  function load() {
    state.events.clear();
    if (Array.isArray(window.SEED_EVENTS)) merge(window.SEED_EVENTS);
    merge(readLS(LS_EVENTS, []));
    prune();
  }
  load();
  setRange(RANGES[prefs.range] !== undefined ? prefs.range : '24h');
  renderSources();
  refresh();
  setInterval(() => { if (document.visibilityState === 'visible') refresh(); }, REFRESH_MS);
  setInterval(render, 30e3); // keep relative times and the sliding window current
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && Date.now() - meta.lastUpdated > REFRESH_MS) refresh(); });

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
})();
