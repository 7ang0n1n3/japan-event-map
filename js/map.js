/* Japan Events Map — lightweight SVG map engine (no dependencies).
 * World coordinates: X = longitude (deg), Y = -mercatorY(lat) expressed in degrees.
 * Screen = World * k + (tx, ty).
 */
(function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const D2R = Math.PI / 180;
  const mercY = (lat) => Math.log(Math.tan(Math.PI / 4 + (lat * D2R) / 2)) / D2R;
  const project = (lon, lat) => [lon, -mercY(lat)];
  const unproject = (X, Y) => [X, (2 * Math.atan(Math.exp(-Y * D2R)) - Math.PI / 2) / D2R];
  const el = (name, attrs, parent) => {
    const n = document.createElementNS(NS, name);
    if (attrs) for (const k in attrs) n.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(n);
    return n;
  };

  // Default framing: whole archipelago incl. Okinawa and Hokkaido.
  const HOME = { minLon: 122.5, maxLon: 146.2, minLat: 23.8, maxLat: 45.7 };
  // Pacific-centred world (countries west of -25° are pre-shifted by +360°, see tools/build_world.py).
  const WORLD = { minLon: -25, maxLon: 349, minLat: -56, maxLat: 80 };
  const X_MIN = -30, X_MAX = 352, Y_MAX = mercY(85);

  class JapanMap {
    constructor(svg, prefs, opts = {}) {
      this.svg = svg;
      this.prefs = prefs;
      this.opts = opts;
      this.world = svg.querySelector('#world');
      this.landG = svg.querySelector('#land');
      this.gratG = svg.querySelector('#graticule');
      this.labelG = svg.querySelector('#labels');
      this.markerG = svg.querySelector('#markers');
      this.k = 1; this.tx = 0; this.ty = 0;
      this.markers = [];
      this.selectedId = null;
      this.prefPaths = new Map();
      this.countries = opts.countries || [];
      this.region = opts.region || null;
      this._raf = 0;
      this._buildCountries();
      this._buildLand();
      this._buildRegion();
      this._buildGraticule();
      this._bind();
      this.home(false);
      new ResizeObserver(() => this._onResize()).observe(svg);
    }

    get size() { const r = this.svg.getBoundingClientRect(); return { w: r.width || 1, h: r.height || 1 }; }

    toScreen(lon, lat) { const [X, Y] = project(lon, lat); return [X * this.k + this.tx, Y * this.k + this.ty]; }
    get zoomRatio() { return this.k / this.fitBounds(HOME, 30).k; }
    toLonLat(sx, sy) { return unproject((sx - this.tx) / this.k, (sy - this.ty) / this.k); }

    _buildLand() {
      for (const p of this.prefs) {
        const path = el('path', { d: this._ringPath(p.rings), 'data-pref': p.id }, this.landG);
        this.prefPaths.set(p.id, path);
      }
    }

    _ringPath(rings, f = (v) => Math.round(v * 1000) / 1000) {
      let d = '';
      for (const ring of rings) {
        ring.forEach(([lon, lat], i) => { const [X, Y] = project(lon, lat); d += (i ? 'L' : 'M') + f(X) + ' ' + f(Y); });
        d += 'Z';
      }
      return d;
    }

    _buildCountries() {
      const g = this.svg.querySelector('#countries');
      const f = (v) => Math.round(v * 100) / 100;
      for (const c of this.countries) el('path', { d: this._ringPath(c.rings, f), 'data-country': c.n }, g);
    }

    _buildRegion() {
      if (!this.region) return;
      const ring = this.region.ring;
      const inner = this._ringPath([ring]);
      const [x0, y0] = [X_MIN - 50, -Y_MAX - 50], [x1, y1] = [X_MAX + 50, Y_MAX + 50];
      el('path', { d: `M${x0} ${y0}L${x1} ${y0}L${x1} ${y1}L${x0} ${y1}Z` + inner, 'fill-rule': 'evenodd', class: 'region-veil' }, this.svg.querySelector('#region-veil'));
      el('path', { d: inner, class: 'region-line' }, this.svg.querySelector('#region-line'));
    }

    _buildGraticule() {
      let d = '';
      for (let lon = -25; lon <= 350; lon += 5) { const [x, y1] = project(lon, -80); const [, y2] = project(lon, 84); d += `M${x} ${y1.toFixed(2)}L${x} ${y2.toFixed(2)}`; }
      for (let lat = -80; lat <= 80; lat += 5) { const [, y] = project(0, lat); d += `M-25 ${y.toFixed(3)}L350 ${y.toFixed(3)}`; }
      el('path', { d }, this.gratG);
    }

    /** keep the view inside the world: centre the axis when it fits, otherwise stop at the edges */
    _clamp() {
      const { w, h } = this.size;
      const ww = (X_MAX - X_MIN) * this.k, wh = 2 * Y_MAX * this.k;
      if (ww <= w) this.tx = (w - ww) / 2 - X_MIN * this.k;
      else this.tx = Math.min(-X_MIN * this.k, Math.max(w - X_MAX * this.k, this.tx));
      if (wh <= h) this.ty = h / 2;
      else this.ty = Math.min(Y_MAX * this.k, Math.max(h - Y_MAX * this.k, this.ty));
    }

    _bind() {
      const svg = this.svg;
      const pointers = new Map();
      let start = null, pinch = null, moved = false;

      svg.addEventListener('wheel', (e) => {
        e.preventDefault();
        const r = svg.getBoundingClientRect();
        const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018));
        this.zoomAt(e.clientX - r.left, e.clientY - r.top, factor);
      }, { passive: false });

      svg.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        svg.setPointerCapture(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        moved = false;
        if (pointers.size === 1) start = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty, target: e.target };
        if (pointers.size === 2) {
          const [a, b] = [...pointers.values()];
          pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), k: this.k };
        }
      });
      svg.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) {
          this.opts.onHover && this.opts.onHover(e);
          return;
        }
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2 && pinch) {
          const [a, b] = [...pointers.values()];
          const r = svg.getBoundingClientRect();
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          this.zoomAt((a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top, (pinch.k * d) / pinch.d / this.k);
          moved = true;
          return;
        }
        if (!start) return;
        const dx = e.clientX - start.x, dy = e.clientY - start.y;
        if (!moved && Math.hypot(dx, dy) < 4) return;
        moved = true;
        svg.classList.add('dragging');
        this.tx = start.tx + dx; this.ty = start.ty + dy;
        this._schedule();
      });
      const end = (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.delete(e.pointerId);
        if (pointers.size < 2) pinch = null;
        if (pointers.size === 0) {
          svg.classList.remove('dragging');
          if (!moved && start && e.type === 'pointerup') {
            const r = svg.getBoundingClientRect();
            const mk = start.target.closest && start.target.closest('.mk');
            const [lon, lat] = this.toLonLat(e.clientX - r.left, e.clientY - r.top);
            this.opts.onClick && this.opts.onClick({ id: mk ? mk.dataset.id : null, lon, lat, event: e });
          }
          start = null;
        }
      };
      svg.addEventListener('pointerup', end);
      svg.addEventListener('pointercancel', end);
      svg.addEventListener('pointerleave', (e) => { if (!pointers.size) this.opts.onHover && this.opts.onHover(null); });
    }

    _onResize() {
      const { w, h } = this.size;
      if (this._last) { // keep the centre fixed on resize
        this.tx += (w - this._last.w) / 2; this.ty += (h - this._last.h) / 2;
      }
      this._last = { w, h };
      this._schedule();
    }

    fitBounds(b, padding = 40) {
      const { w, h } = this.size;
      const [x1, y1] = project(b.minLon, b.maxLat), [x2, y2] = project(b.maxLon, b.minLat);
      const padBottom = this.opts.padBottom ? this.opts.padBottom() : 0;
      const k = Math.min((w - padding * 2) / (x2 - x1), (h - padding * 2 - padBottom) / (y2 - y1));
      return { k, tx: (w - (x2 - x1) * k) / 2 - x1 * k, ty: (h - padBottom - (y2 - y1) * k) / 2 - y1 * k };
    }

    home(animate = true) {
      const v = this.fitBounds(HOME, 30);
      this._last = this.size;
      animate ? this._animate(v) : (Object.assign(this, v), this._schedule());
    }

    showWorld(animate = true) {
      const v = this.fitBounds(WORLD, 10);
      animate ? this._animate(v, 750) : (Object.assign(this, v), this._schedule());
    }

    zoomAt(sx, sy, factor) {
      const k = Math.max(this._minK(), Math.min(this._maxK(), this.k * factor));
      const f = k / this.k;
      this.tx = sx - (sx - this.tx) * f;
      this.ty = sy - (sy - this.ty) * f;
      this.k = k;
      this._schedule();
    }
    zoomBy(factor) { const { w, h } = this.size; this._animate(this._zoomTarget(w / 2, h / 2, factor)); }
    _zoomTarget(sx, sy, factor) {
      const k = Math.max(this._minK(), Math.min(this._maxK(), this.k * factor));
      const f = k / this.k;
      return { k, tx: sx - (sx - this.tx) * f, ty: sy - (sy - this.ty) * f };
    }
    _minK() { return this.fitBounds(WORLD, 10).k * 0.9; }
    _maxK() { return this.fitBounds(HOME, 30).k * 40; }

    flyTo(lon, lat, minZoom = 3) {
      const { w, h } = this.size;
      const base = this.fitBounds(HOME, 30).k;
      const k = Math.max(this.k, base * minZoom);
      const [X, Y] = project(lon, lat);
      const padBottom = this.opts.padBottom ? this.opts.padBottom() : 0;
      this._animate({ k, tx: w / 2 - X * k, ty: (h - padBottom) / 2 - Y * k });
    }

    _animate(to, ms = 550) {
      const from = { k: this.k, tx: this.tx, ty: this.ty };
      const t0 = performance.now();
      cancelAnimationFrame(this._anim);
      // interpolate in a way that keeps the motion smooth when zoom changes
      const step = (now) => {
        let t = Math.min(1, (now - t0) / ms);
        t = 1 - Math.pow(1 - t, 3);
        const k = from.k * Math.pow(to.k / from.k, t);
        // interpolate the world point at the screen centre
        const { w, h } = this.size;
        const cx0 = (w / 2 - from.tx) / from.k, cy0 = (h / 2 - from.ty) / from.k;
        const cx1 = (w / 2 - to.tx) / to.k, cy1 = (h / 2 - to.ty) / to.k;
        const cx = cx0 + (cx1 - cx0) * t, cy = cy0 + (cy1 - cy0) * t;
        this.k = k; this.tx = w / 2 - cx * k; this.ty = h / 2 - cy * k;
        this._render();
        if (t < 1) this._anim = requestAnimationFrame(step);
      };
      this._anim = requestAnimationFrame(step);
    }

    _schedule() {
      if (this._raf) return;
      this._raf = requestAnimationFrame(() => { this._raf = 0; this._render(); });
    }

    _render() {
      this._clamp();
      this.world.setAttribute('transform', `matrix(${this.k} 0 0 ${this.k} ${this.tx} ${this.ty})`);
      this._renderLabels();
      this._renderMarkers();
      this.opts.onView && this.opts.onView();
    }

    _renderLabels() {
      const base = this.fitBounds(HOME, 30).k;
      const ratio = this.k / base;
      this.labelG.textContent = '';
      const { w, h } = this.size;
      // country labels (Japan's neighbours and, when zoomed out, the world)
      if (ratio < 4) {
        const maxRank = ratio < 0.12 ? 2 : ratio < 0.3 ? 3 : ratio < 0.7 ? 4 : 5;
        const placed = []; // simple collision avoidance: skip labels that overlap one already drawn
        const put = (lon, lat, text, cls) => {
          const [sx, sy] = this.toScreen(lon, lat);
          if (sx < -60 || sy < -20 || sx > w + 60 || sy > h + 20) return;
          const hw = text.length * 3.6 + 4, box = [sx - hw, sy - 9, sx + hw, sy + 4];
          if (placed.some((q) => box[0] < q[2] && box[2] > q[0] && box[1] < q[3] && box[3] > q[1])) return;
          placed.push(box);
          el('text', { x: sx.toFixed(1), y: sy.toFixed(1), class: cls }, this.labelG).textContent = text;
        };
        if (ratio < 0.7) put(ratio < 0.3 ? 166 : 150, ratio < 0.3 ? 38 : 31, 'JAPAN  日本', 'country japan');
        const ranked = this.countries.filter((c) => c.r <= maxRank).sort((x, y) => x.r - y.r);
        for (const c of ranked) put(c.l[0], c.l[1], c.n.toUpperCase(), 'country');
      }
      if (ratio <= 2.2) return;
      const ja = ratio > 5;
      for (const p of this.prefs) {
        const [sx, sy] = this.toScreen(p.c[0], p.c[1]);
        if (sx < -50 || sy < -20 || sx > w + 50 || sy > h + 20) continue;
        const t = el('text', { x: sx.toFixed(1), y: sy.toFixed(1) }, this.labelG);
        t.textContent = ja ? `${p.en} ${p.ja}` : p.en;
      }
    }

    /** markers: [{id, lon, lat, type, color, r, icon, pulse, ended, severity}] */
    setMarkers(markers, selectedId) {
      this.markers = markers;
      this.selectedId = selectedId;
      this._renderMarkers();
    }

    _renderMarkers() {
      const g = this.markerG;
      g.textContent = '';
      const { w, h } = this.size;
      const base = this.fitBounds(HOME, 30).k;
      const ratio = this.k / base;
      const zs = ratio < 0.6 ? Math.max(0.45, ratio * 1.4) : Math.min(1.6, Math.max(0.85, Math.sqrt(ratio) * 0.9)); // shrink when zoomed out to the world
      // draw biggest first so small ones stay clickable on top
      const list = this.markers.slice().sort((a, b) => (b.r || 0) - (a.r || 0));
      let selNode = null;
      for (const m of list) {
        const [sx, sy] = this.toScreen(m.lon, m.lat);
        if (sx < -40 || sy < -40 || sx > w + 40 || sy > h + 40) continue;
        const node = el('g', { class: 'mk' + (m.ended ? ' ended' : ''), transform: `translate(${sx.toFixed(1)} ${sy.toFixed(1)})`, 'data-id': m.id, style: `--c:${m.color}` }, g);
        if (m.shape === 'dot') {
          const r = m.r * zs;
          if (m.pulse) el('circle', { class: 'pulse', r: r.toFixed(1) }, node);
          el('circle', { class: 'dot', r: r.toFixed(1), 'fill-opacity': m.opacity != null ? m.opacity : 0.55 }, node);
          el('circle', { class: 'core', r: Math.max(1.6, r * 0.28).toFixed(1) }, node);
          if (m.id === this.selectedId) el('circle', { class: 'sel-ring', r: (r + 5).toFixed(1) }, node);
        } else {
          const r = 11 * zs * (m.scale || 1);
          if (m.pulse) el('circle', { class: 'pulse', r: r.toFixed(1) }, node);
          el('circle', { class: 'badge-bg', r: r.toFixed(1) }, node);
          const s = r * 1.15;
          el('use', { href: '#i-' + m.type, class: 'badge-ico', x: (-s / 2).toFixed(1), y: (-s / 2).toFixed(1), width: s.toFixed(1), height: s.toFixed(1) }, node);
          if (m.id === this.selectedId) el('circle', { class: 'sel-ring', r: (r + 5).toFixed(1) }, node);
        }
        if (m.id === this.selectedId) selNode = node;
      }
      if (selNode) g.appendChild(selNode); // selected on top
    }

    /** tints: Map<prefId, {color, level(0-100)}> */
    setPrefTints(tints) {
      for (const [id, path] of this.prefPaths) {
        const t = tints.get(id);
        if (t) { path.classList.add('tint'); path.style.setProperty('--tint', t.color); path.style.setProperty('--lvl', t.level); }
        else { path.classList.remove('tint'); path.style.removeProperty('--tint'); path.style.removeProperty('--lvl'); }
      }
    }
  }

  window.JapanMap = JapanMap;
})();
