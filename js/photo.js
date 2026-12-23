// Error waveforms on the statistics page: draws a PhotoScene (BleCan.Analysis) on a canvas, as Studio's PhotoPlot does.
// Wheel or pinch zooms, drag pans, double click / double tap goes back to the wrong bit; pointing shows level, time and bit.
// create(canvas) gives one plot; two of the same frame can be tied together: both show the same bits (twin).
const RIGHT = 10;
const FONT = '"Segoe UI", "Microsoft JhengHei UI", "Yu Gothic UI", sans-serif';

export function create(cv) {
  let ctx = cv.getContext('2d'), ro = null, raf = 0, s = null, from = 0, to = 1, peer = null;
  let left = 60;                       // room for the names of the levels, as long as they are
  let mouse = null, drag = null, pinch = null, lastTap = 0;
  const pointers = new Map(), colour = {};
  // with little height everything stands closer together
  const close = () => cv.clientHeight < 250;
  const NAME = () => close() ? 2 : 10, BIT = () => close() ? 23 : 34, HIGH = () => close() ? 50 : 76, FOOT = () => close() ? 19 : 24;

  function attach() {
    const css = getComputedStyle(document.documentElement);
    for (const n of ['text', 'text2', 'text3', 'line', 'bg2', 'bg3', 'accent', 'accent2', 'tx', 'err']) colour[n] = css.getPropertyValue('--' + n).trim();
    cv.style.touchAction = 'none';
    cv.addEventListener('wheel', onWheel, { passive: false });
    cv.addEventListener('pointerdown', onDown);
    cv.addEventListener('pointermove', onMove);
    cv.addEventListener('pointerup', onUp);
    cv.addEventListener('pointercancel', onUp);
    cv.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') { mouse = null; redraw(); } });
    cv.addEventListener('dblclick', () => look('wrong'));
    ro = new ResizeObserver(redraw);
    ro.observe(cv);
    redraw();
  }

  function detach() {
    ro?.disconnect();
    if (raf) cancelAnimationFrame(raf);
    ctx = null; peer = null;
  }

  function show(scene) {
    s = scene; mouse = null;
    if (!s) { redraw(); return; }
    ctx.font = '11.5px ' + FONT;
    left = Math.max(60, Math.ceil(Math.max(ctx.measureText(s.high).width, ctx.measureText(s.low).width)) + 14);
    look('wrong');
  }
  function look(what) { if (s) view(...s[what]); }

  /** For tests: the part in view, and what is under a time. */
  function state() { return s && { from, to, anchor: s.anchor, at: under((from + to) / 2) }; }

  function twin(other) { peer = other; }
  /** The part to show, counted from the bit that both have in the middle. */
  function follow(a, b) { if (s) view(a + s.anchor, b + s.anchor, false); }

  function view(a, b, lead = true) {
    const max = s.end - s.start, w = Math.min(max, Math.max(b - a, Math.min(4 * s.bit, max)));
    from = Math.min(Math.max((a + b - w) / 2, s.start), s.end - w);
    to = from + w;
    redraw();
    if (lead) peer?.follow(from - s.anchor, to - s.anchor);
  }

  const plot = () => Math.max(1, cv.clientWidth - left - RIGHT);
  const X = ns => left + (ns - from) / (to - from) * plot();
  const ns = x => from + (x - left) / plot() * (to - from);
  const place = e => { const b = cv.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const time = v => Math.abs(v) >= 1000 ? trim(v / 1000, 3, 1) + ' µs' : Math.round(v) + ' ns';
  const trim = (v, most, least) => { let t = v.toFixed(most); while (t.endsWith('0') && t.length - t.indexOf('.') - 1 > least) t = t.slice(0, -1); return t.endsWith('.') ? t.slice(0, -1) : t; };

  function zoom(at, k) { view(at - (at - from) * k, at + (to - at) * k); }

  function onWheel(e) {
    if (!s) return;
    e.preventDefault();
    zoom(ns(Math.min(Math.max(place(e).x, left), cv.clientWidth - RIGHT)), e.deltaY < 0 ? 1 / 1.25 : 1.25);
  }

  function onDown(e) {
    if (!s) return;
    cv.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, place(e));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinch = { gap: Math.max(20, Math.abs(a.x - b.x)), from, to, at: ns((a.x + b.x) / 2) };
      drag = null;
      return;
    }
    drag = { x: place(e).x, from, to };
    if (e.pointerType !== 'mouse') {
      if (performance.now() - lastTap < 300) look('wrong');
      lastTap = performance.now();
    }
  }

  function onMove(e) {
    if (!s) return;
    const p = place(e);
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, p);
    if (pinch && pointers.size === 2) {
      const [a, b] = [...pointers.values()], k = pinch.gap / Math.max(20, Math.abs(a.x - b.x));
      view(pinch.at - (pinch.at - pinch.from) * k, pinch.at + (pinch.to - pinch.at) * k);
      return;
    }
    if (drag && Math.abs(p.x - drag.x) > 2) {
      const by = (drag.x - p.x) / plot() * (drag.to - drag.from);
      view(drag.from + by, drag.to + by);
    }
    mouse = p;
    redraw();
  }

  function onUp(e) {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinch = null;
    if (pointers.size === 0) drag = null;
  }

  function redraw() { if (ctx && !raf) raf = requestAnimationFrame(() => { raf = 0; draw(); }); }

  // "dominant 2.0 µs  DLC bit 1", as PhotoScene.At
  function under(t) {
    let k = s.turns.length - 1;
    while (k >= 0 && s.turns[k] > t) k--;
    const c = s.cells.find(c => t >= c[0] && t < c[1]);
    const level = k >= 0 && k + 1 < s.turns.length ? (s.first !== (k % 2 === 0) ? s.high : s.low) + ' ' + time(s.turns[k + 1] - s.turns[k]) : '';
    return c && c[5] ? level + (level ? '  ' : '') + c[5] : level;
  }

  function draw() {
    if (!ctx) return;
    const w = cv.clientWidth, h = cv.clientHeight, dpr = window.devicePixelRatio || 1;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!s || w < 160) return;
    const near = close(), name = NAME(), bit = BIT(), high = HIGH(), foot = FOOT();
    const low = near ? Math.max(high + 30, h - foot - 26) : Math.max(high + 40, Math.min(high + 150, h - foot - 58)), right = w - RIGHT, px = s.bit / (to - from) * plot(), words = low + (near ? 17 : 32);
    const say = (t, x, y, c, size = 12, align = 'center') => { ctx.font = size + 'px ' + FONT; ctx.fillStyle = c; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(t, x, y); };
    const line = (x0, y0, x1, y1, c, width = 1) => { ctx.strokeStyle = c; ctx.lineWidth = width; ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke(); };
    const box = (x0, x1, y0, y1, c, alpha) => { ctx.globalAlpha = alpha; ctx.fillStyle = c; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); ctx.globalAlpha = 1; };
    say(s.high, left - 9, high, colour.text3, 11.5, 'right');
    say(s.low, left - 9, low, colour.text3, 11.5, 'right');
    ctx.save();
    ctx.beginPath(); ctx.rect(left, 0, right - left, h); ctx.clip();
    for (const [a, b, digit, dim, shade] of s.cells) {
      const x0 = X(a), x1 = X(b);
      if (x1 < left || x0 > right) continue;
      if (shade === 1) box(x0, Math.max(x0 + 2, x1), bit - 2, low + 12, colour.err, .22);
      else if (shade === 2) box(x0, x1, bit - 2, low + 12, colour.tx, .13);
      if (px >= 5) line(x0, bit, x0, low + 12, colour.bg3);
      if (px >= 9) say(digit, (x0 + x1) / 2, bit + 8, shade === 1 ? colour.err : dim ? colour.text3 : colour.text, px < 12 ? 10 : 12);
    }
    for (const [a, b, field] of s.fields) {
      const x0 = X(a), x1 = X(b);
      if (x1 < left || x0 > right) continue;
      line(x0 + 1.5, name + 18, x1 - 1.5, name + 18, colour.accent2, 2);
      const l = Math.max(x0, left), r = Math.min(x1, right);
      ctx.font = '11.5px ' + FONT;
      if (ctx.measureText(field).width < r - l - 1) say(field, (l + r) / 2, name + 8, colour.text2, 11.5);
    }
    ctx.strokeStyle = colour.accent; ctx.lineWidth = 1.8; ctx.lineJoin = 'miter';
    ctx.beginPath();
    let level = s.first;
    ctx.moveTo(X(s.start), level ? high : low);
    for (const t of s.turns) {
      ctx.lineTo(X(t), level ? high : low);
      level = !level;
      ctx.lineTo(X(t), level ? high : low);
    }
    ctx.lineTo(X(s.end), level ? high : low);
    ctx.stroke();
    if (s.pulse) { const x0 = X(s.pulse[0]); box(x0, Math.max(x0 + 2, X(s.pulse[1])), high - 4, low + 4, colour.err, .56); }
    const used = [];
    for (const [at, text, wrong] of s.marks) {
      const x = X(at);
      if (x < left || x > right) continue;
      ctx.font = '12px ' + FONT;
      const tw = ctx.measureText(text).width, tx = Math.min(Math.max(x - tw / 2, left), Math.max(left, right - tw)), c = wrong ? colour.err : colour.tx;
      const row = used.some(u => u[0] < tx + tw + 8 && u[1] > tx - 8) ? 1 : 0;
      used.push([tx, tx + tw]);
      line(x, Math.min(low + 12, words - 9), x, words - 9 + 16 * row, c);
      say(text, tx, words + 16 * row, c, 12, 'left');
    }
    const span = to - from, axis = h - foot;
    let step = 10 ** Math.floor(Math.log10(span / 5));
    step *= span / step > 25 ? 5 : span / step > 12 ? 2 : 1;
    for (let i = Math.ceil(from / step); i * step <= to; i++) {
      const x = X(i * step);
      line(x, axis, x, axis + 4, colour.text3);
      if (x >= left + 12 && x <= right - 14) say(trim(i * step / 1000, 3, 0) || '0', x, axis + 13, colour.text3, 10.5);
    }
    if (mouse && !pinch && mouse.x >= left && mouse.x <= right) {
      const t = under(ns(mouse.x));
      line(mouse.x, bit, mouse.x, axis, colour.text3);
      if (t) {
        ctx.font = '12.5px ' + FONT;
        const tw = ctx.measureText(t).width, tx = mouse.x + 22 + tw > right ? Math.max(left + 8, mouse.x - 18 - tw) : mouse.x + 12;
        ctx.fillStyle = colour.bg2; ctx.strokeStyle = colour.line; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.roundRect(tx - 7, high + 12, tw + 14, 26, 5); ctx.fill(); ctx.stroke();
        say(t, tx, high + 25, colour.text, 12.5, 'left');
      }
    }
    ctx.restore();
    say('µs', left - 9, axis + 13, colour.text3, 10.5, 'right');
  }

  attach();
  const plotApi = { show, look, state, twin, follow, detach };
  cv.wavePlot = plotApi;        // for tests
  return plotApi;
}
