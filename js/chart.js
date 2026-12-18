// The charts page's curves (Studio's SignalPlot): samples from ChartWork are kept here, 200,000 a signal, across page
// changes; the canvas draws them over measurement time. Overlay: every signal on its own scale, the active one sets
// the axis; lanes: one band a signal. Following: the right edge is the newest time. Wheel or pinch zooms, drag pans
// (and stops following), double click / double tap shows everything. Dense data: one min/max pair a pixel column.
const CAP = 200000;
const COLORS = ['#45D6AE', '#F0B44C', '#6FB7FF', '#FF7DA5', '#B4A7FF', '#C4E86A', '#5FDCF5', '#FF9A62'];
const L = 64, R = 16, T = 12, B = 28;
const series = new Map();      // key -> {meta, t, v, n, min, max}
let order = [];                // keys in legend order
let now = 0, nowAt = 0, running = false;
const st = { follow: true, span: 10, t1: 10, lanes: false, active: 0 };
let cv = null, ctx = null, ref = null, raf = 0, ro = null, mouse = null, drag = null, pinch = null, lastTap = 0;
const pointers = new Map();

export function define(list) {
  const keep = new Map();
  for (const m of list) {
    const s = series.get(m.key) || { t: new Float64Array(CAP), v: new Float64Array(CAP), n: 0, min: Infinity, max: -Infinity };
    s.meta = m;
    keep.set(m.key, s);
  }
  series.clear();
  for (const [k, s] of keep) series.set(k, s);
  order = list.map(m => m.key);
  if (st.active && !series.has(st.active)) st.active = 0;
  redraw();
}

export function push(bytes, t, run) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  while (at + 8 <= bytes.byteLength) {
    const key = dv.getInt32(at, true), count = dv.getInt32(at + 4, true);
    at += 8;
    const s = series.get(key);
    for (let i = 0; i < count; i++, at += 16) {
      if (!s) continue;
      const v = dv.getFloat64(at + 8, true), j = s.n % CAP;
      s.t[j] = dv.getFloat64(at, true);
      s.v[j] = v;
      s.n++;
      if (v < s.min) s.min = v;
      if (v > s.max) s.max = v;
    }
  }
  setNow(t, run);
}

export function now_(t, run) { setNow(t, run); }
export { now_ as now };

function setNow(t, run) {
  const moved = t !== now || run !== running;
  now = t; nowAt = performance.now(); running = run;
  if (moved || !st.follow) redraw();
}

export function clear() {
  for (const s of series.values()) { s.n = 0; s.min = Infinity; s.max = -Infinity; }
  now = 0; st.t1 = st.span;
  redraw();
}

export function view(o) {
  if (o.follow !== undefined) st.follow = o.follow;
  if (o.span !== undefined) st.span = o.span;
  if (o.lanes !== undefined) st.lanes = o.lanes;
  if (o.active !== undefined) st.active = o.active;
  redraw();
}

export function fit() {
  st.span = Math.max(1, now);
  st.t1 = Math.max(st.span, now);
  st.follow = running;
  tell();
  redraw();
}

export function attach(canvas, dotnet) {
  cv = canvas; ref = dotnet; ctx = cv.getContext('2d');
  cv.style.touchAction = 'none';
  cv.addEventListener('wheel', onWheel, { passive: false });
  cv.addEventListener('pointerdown', onDown);
  cv.addEventListener('pointermove', onMove);
  cv.addEventListener('pointerup', onUp);
  cv.addEventListener('pointercancel', onUp);
  cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { mouse = null; redraw(); } });
  cv.addEventListener('dblclick', () => fit());
  ro = new ResizeObserver(() => redraw());
  ro.observe(cv);
  redraw();
}

export function detach() {
  if (ro) ro.disconnect();
  ro = null;
  cv = null; ctx = null; ref = null; mouse = null; drag = null; pinch = null; pointers.clear();
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
}

function tell() { if (ref) ref.invokeMethodAsync('OnFollow', st.follow, st.span); }

function redraw() {
  if (!cv || raf) return;
  raf = requestAnimationFrame(() => { raf = 0; draw(); if (cv && st.follow && running) redraw(); });
}

// the measurement time now: the last one ChartWork sent, carried on while running (it sends ten times a second)
function nowT() { return running ? now + Math.min(0.3, (performance.now() - nowAt) / 1000) : now; }

function rect() {
  const w = cv.clientWidth, h = cv.clientHeight;
  return { x: L, y: T, w: Math.max(10, w - L - R), h: Math.max(10, h - T - B) };
}

function lower(s, t) {
  let lo = Math.max(0, s.n - CAP), hi = s.n;
  while (lo < hi) { const m = (lo + hi) >> 1; if (s.t[m % CAP] < t) lo = m + 1; else hi = m; }
  return lo;
}

function valueAt(s, t) {
  const first = Math.max(0, s.n - CAP), i = lower(s, t);
  if (i < s.n && s.t[i % CAP] === t) return s.v[i % CAP];
  return i - 1 >= first ? s.v[(i - 1) % CAP] : NaN;
}

function range(s, t0, t1) {
  const first = Math.max(0, s.n - CAP), i0 = Math.max(first, lower(s, t0) - 1), i1 = Math.min(s.n - 1, lower(s, t1));
  let lo = Infinity, hi = -Infinity;
  const stride = Math.max(1, Math.floor((i1 - i0) / 4000));
  for (let i = i0; i <= i1; i += stride) { const v = s.v[i % CAP]; if (v < lo) lo = v; if (v > hi) hi = v; }
  if (lo === Infinity) { lo = s.min === Infinity ? 0 : s.min; hi = s.max === -Infinity ? 1 : s.max; }
  if (hi - lo < 1e-9) { const r = Math.max(Math.abs(lo) * 0.05, (s.meta.factor || 1) * 2); lo -= r; hi += r; }
  return [lo, hi];
}

function nice(raw) {
  const e = Math.pow(10, Math.floor(Math.log10(raw))), f = raw / e;
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * e;
}
const ftime = (t, step) => step >= 1 ? t.toFixed(0) + ' s' : step >= 0.1 ? t.toFixed(1) : step >= 0.01 ? t.toFixed(2) : t.toFixed(3);
const fnum = v => Math.abs(v) >= 1000 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);

export function shown(m, v) {
  if (Number.isNaN(v)) return '—';
  if (m.factor) {
    const raw = Math.round((v - m.offset) / m.factor), t = m.vt[String(raw)];
    if (t !== undefined) return `${t}  (${Number(v.toPrecision(6))})`;
  }
  const s = v.toFixed(m.dec);
  return m.unit ? s + ' ' + m.unit : s;
}

function draw() {
  if (!cv) return;
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const c = ctx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);
  const pr = rect(), tn = nowT();
  if (st.follow) st.t1 = Math.max(st.span, tn);
  const t1 = st.t1, t0 = t1 - st.span, span = st.span;
  c.fillStyle = '#14181D'; c.strokeStyle = '#39424E'; c.lineWidth = 1;
  c.beginPath(); c.roundRect(pr.x + .5, pr.y + .5, pr.w - 1, pr.h - 1, 6); c.fill(); c.stroke();

  // time grid
  c.font = '11px Bahnschrift, "Segoe UI", sans-serif'; c.textBaseline = 'top'; c.textAlign = 'center';
  const step = nice(span / Math.max(2, pr.w / 110));
  c.setLineDash([1, 3]); c.strokeStyle = 'rgba(255,255,255,.11)';
  for (let t = Math.ceil(t0 / step) * step; t <= t1 + 1e-9; t += step) {
    const x = Math.round(pr.x + (t - t0) / span * pr.w) + .5;
    c.beginPath(); c.moveTo(x, pr.y + 1); c.lineTo(x, pr.y + pr.h - 1); c.stroke();
    c.fillStyle = '#8E9AA9'; c.fillText(ftime(t, step), x, pr.y + pr.h + 6);
  }
  c.setLineDash([]);

  const vis = order.map(k => series.get(k)).filter(s => s && s.meta.visible);
  if (!vis.length) return;
  const lanes = st.lanes ? vis.length : 1, laneH = pr.h / lanes;
  c.save();
  c.beginPath(); c.rect(pr.x, pr.y, pr.w, pr.h); c.clip();
  vis.forEach((s, k) => {
    const lr = st.lanes ? { x: pr.x, y: pr.y + k * laneH, w: pr.w, h: laneH } : pr;
    let [lo, hi] = range(s, t0, t1);
    const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
    const col = COLORS[s.meta.color % COLORS.length];
    if (st.lanes) {
      if (k > 0) { c.strokeStyle = 'rgba(255,255,255,.17)'; c.beginPath(); c.moveTo(lr.x, Math.round(lr.y) + .5); c.lineTo(lr.x + lr.w, Math.round(lr.y) + .5); c.stroke(); }
      c.fillStyle = col; c.textAlign = 'left'; c.textBaseline = 'top'; c.font = '11px "Segoe UI", sans-serif';
      c.fillText(s.meta.name, lr.x + 8, lr.y + 4);
    } else if (k === 0 || s.meta.key === st.active) {
      c.setLineDash([1, 3]); c.strokeStyle = 'rgba(255,255,255,.11)';
      for (let i = 1; i < 5; i++) { const y = Math.round(pr.y + pr.h * i / 5) + .5; c.beginPath(); c.moveTo(pr.x + 1, y); c.lineTo(pr.x + pr.w - 1, y); c.stroke(); }
      c.setLineDash([]);
    }
    drawSeries(c, s, lr, t0, t1, lo, hi, col, st.lanes || !st.active || s.meta.key === st.active, tn);
  });
  c.restore();

  // value axis: each lane, or the active (else first) signal
  c.font = '10.5px Bahnschrift, "Segoe UI", sans-serif'; c.textAlign = 'right';
  if (st.lanes) {
    vis.forEach((s, k) => {
      const [lo, hi] = range(s, t0, t1), y = pr.y + k * laneH;
      c.fillStyle = COLORS[s.meta.color % COLORS.length];
      c.textBaseline = 'top'; c.fillText(fnum(hi), pr.x - 8, y + 2);
      c.textBaseline = 'bottom'; c.fillText(fnum(lo), pr.x - 8, y + laneH - 2);
    });
  } else {
    const a = vis.find(s => s.meta.key === st.active) || vis[0];
    let [lo, hi] = range(a, t0, t1);
    const pad = (hi - lo) * 0.1; lo -= pad; hi += pad;
    c.fillStyle = COLORS[a.meta.color % COLORS.length]; c.textBaseline = 'middle';
    for (let i = 0; i <= 5; i++) c.fillText(fnum(hi - (hi - lo) * i / 5), pr.x - 8, pr.y + pr.h * i / 5);
  }

  // cursor readout
  if (mouse && !drag && !pinch && mouse.x >= pr.x && mouse.x <= pr.x + pr.w && mouse.y >= pr.y && mouse.y <= pr.y + pr.h) {
    const t = t0 + (mouse.x - pr.x) / pr.w * span;
    c.setLineDash([4, 3]); c.strokeStyle = 'rgba(233,238,244,.69)';
    c.beginPath(); c.moveTo(Math.round(mouse.x) + .5, pr.y); c.lineTo(Math.round(mouse.x) + .5, pr.y + pr.h); c.stroke();
    c.setLineDash([]);
    c.font = '11.5px "Segoe UI", "Microsoft JhengHei UI", "Yu Gothic UI", sans-serif'; c.textAlign = 'left'; c.textBaseline = 'top';
    const head = `t = ${t.toFixed(4)} s`, lines = vis.map(s => [`${s.meta.name}  ${shown(s.meta, valueAt(s, t))}`, COLORS[s.meta.color % COLORS.length]]);
    let tw = c.measureText(head).width;
    for (const [txt] of lines) tw = Math.max(tw, c.measureText(txt).width + 14);
    const lh = 17, th = lh * (lines.length + 1) + 6;
    let bx = mouse.x + 14;
    const by = Math.max(pr.y + 4, Math.min(mouse.y - th / 2, pr.y + pr.h - th - 14));
    if (bx + tw + 20 > pr.x + pr.w) bx = mouse.x - tw - 34;
    c.fillStyle = 'rgba(30,35,42,.94)'; c.strokeStyle = '#39424E';
    c.beginPath(); c.roundRect(bx + .5, by + .5, tw + 20, th + 8, 6); c.fill(); c.stroke();
    c.fillStyle = '#E9EEF4'; c.fillText(head, bx + 10, by + 6);
    lines.forEach(([txt, col], i) => {
      const y = by + 6 + lh * (i + 1) + 2;
      c.fillStyle = col; c.beginPath(); c.arc(bx + 14, y + 7, 3.5, 0, 7); c.fill();
      c.fillStyle = '#E9EEF4'; c.fillText(txt, bx + 24, y);
    });
  }
}

function drawSeries(c, s, r, t0, t1, lo, hi, col, strong, tn) {
  if (!s.n) return;
  const first = Math.max(0, s.n - CAP), i0 = Math.max(first, lower(s, t0) - 1), i1 = Math.min(s.n - 1, lower(s, t1));
  if (i1 < i0) return;
  const sx = r.w / (t1 - t0), sy = r.h / (hi - lo), bottom = r.y + r.h;
  const X = t => r.x + (t - t0) * sx, Y = v => bottom - (v - lo) * sy;
  c.beginPath();
  const n = i1 - i0 + 1;
  let lastY = 0;
  if (n > r.w * 2) {
    const cols = Math.floor(r.w) + 1;
    let i = i0, started = false;
    for (let px = 0; px < cols && i <= i1; px++) {
      const end = t0 + (px + 1) / sx;
      let mn = Infinity, mx = -Infinity, f = NaN, l = 0;
      while (i <= i1 && s.t[i % CAP] < end) { const v = s.v[i % CAP]; i++; if (Number.isNaN(f)) f = v; l = v; if (v < mn) mn = v; if (v > mx) mx = v; }
      if (Number.isNaN(f)) continue;
      const x = r.x + px + .5;
      if (!started) { c.moveTo(x, Y(f)); started = true; } else c.lineTo(x, Y(f));
      c.lineTo(x, Y(mn)); c.lineTo(x, Y(mx)); c.lineTo(x, Y(l));
      lastY = Y(l);
    }
  } else {
    const step = s.meta.step;
    let pv = s.v[i0 % CAP];
    c.moveTo(X(s.t[i0 % CAP]), Y(pv));
    for (let i = i0 + 1; i <= i1; i++) {
      const x = X(s.t[i % CAP]), v = s.v[i % CAP];
      if (step) c.lineTo(x, Y(pv));
      c.lineTo(x, Y(v));
      pv = v;
    }
    lastY = Y(pv);
    if (st.follow && s.t[i1 % CAP] < t1) c.lineTo(X(Math.min(t1, tn)), lastY);
  }
  c.lineJoin = 'round';
  if (strong) { c.strokeStyle = col + '30'; c.lineWidth = 5; c.stroke(); }
  c.strokeStyle = strong ? col : col + '90'; c.lineWidth = strong ? 1.6 : 1.2; c.stroke();
  if (st.follow && strong) {
    const x = Math.min(r.x + r.w - 2, X(Math.min(t1, tn)));
    c.fillStyle = col + '40'; c.beginPath(); c.arc(x, lastY, 6, 0, 7); c.fill();
    c.fillStyle = col; c.beginPath(); c.arc(x, lastY, 2.6, 0, 7); c.fill();
  }
}

// ---- input
function zoomAt(x, factor) {
  const pr = rect(), frac = Math.min(1, Math.max(0, (x - pr.x) / pr.w)), t0 = st.t1 - st.span, tAt = t0 + frac * st.span;
  st.span = Math.min(1e6, Math.max(0.005, st.span * factor));
  if (!st.follow) st.t1 = tAt + (1 - frac) * st.span;
  tell();
  redraw();
}

function onWheel(e) {
  e.preventDefault();
  zoomAt(e.offsetX, e.deltaY < 0 ? 0.8 : 1.25);
}

function onDown(e) {
  cv.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (pointers.size === 2) {
    const [a, b] = [...pointers.values()];
    pinch = { d: Math.abs(a.x - b.x) || 1, span: st.span, cx: (a.x + b.x) / 2 };
    drag = null;
    return;
  }
  if (e.pointerType !== 'mouse') {
    const t = performance.now();
    if (t - lastTap < 300) { fit(); lastTap = 0; return; }
    lastTap = t;
    mouse = { x: e.offsetX, y: e.offsetY };
  }
  drag = { x: e.offsetX, t1: st.t1, moved: false };
}

function onMove(e) {
  if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (pinch && pointers.size === 2) {
    const [a, b] = [...pointers.values()], d = Math.abs(a.x - b.x) || 1;
    const want = Math.min(1e6, Math.max(0.005, pinch.span * pinch.d / d));
    zoomAt(pinch.cx, want / st.span);
    return;
  }
  if (e.pointerType === 'mouse' || !drag) mouse = { x: e.offsetX, y: e.offsetY };
  if (drag) {
    const dx = e.offsetX - drag.x;
    if (Math.abs(dx) > 3) {
      if (!drag.moved) { drag.moved = true; if (st.follow) { st.follow = false; tell(); } }
      mouse = e.pointerType === 'mouse' ? mouse : null;
      st.t1 = drag.t1 - dx / rect().w * st.span;
    }
  }
  redraw();
}

function onUp(e) {
  pointers.delete(e.pointerId);
  if (pointers.size < 2) pinch = null;
  if (drag && !drag.moved && e.pointerType !== 'mouse') mouse = { x: e.offsetX, y: e.offsetY };
  drag = null;
  redraw();
}

// state for checks: signals with their sample count, the measurement time, whether a canvas is attached
export function info() {
  return { series: order.map(k => ({ key: k, name: series.get(k).meta.name, n: series.get(k).n })), now, running, attached: !!cv, follow: st.follow, span: st.span };
}
