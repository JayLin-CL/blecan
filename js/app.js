// Page helpers for the browser version: language, local storage, saving and sharing files.
export function language() {
  const s = localStorage.getItem('blecan.lang');
  if (s) return s;
  const n = (navigator.language || 'en').toLowerCase();
  return n.startsWith('zh') ? 'zh' : n.startsWith('ja') ? 'ja' : 'en';
}

export function setLanguage(code) { localStorage.setItem('blecan.lang', code); location.reload(); }

export function load(key) { return localStorage.getItem(key); }
export function store(key, value) { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); }

// For opening the page without a network: the service worker keeps what is asked for from the moment it is there. On the first visit that is too late for most files, so what it missed is added here.
export async function keepFiles() {
  if (!navigator.serviceWorker || !window.caches) return;
  await navigator.serviceWorker.ready;
  const copy = await caches.open('blecan-web'), files = [...document.querySelectorAll('link[rel=stylesheet], link[rel=modulepreload]')].map(e => e.href);
  for (const e of performance.getEntriesByType('resource')) if (e.name.startsWith(document.baseURI)) files.push(e.name);
  await Promise.all([...new Set(files)].map(async f => { if (!await copy.match(f)) await copy.add(f).catch(() => { }); }));        // the network is gone already: at the next visit
}

// what can be larger than local storage takes (5 MB for the whole site): the settings of each machine, with its database
let base = null;
function database() {
  return base ??= new Promise((ok, no) => {
    const r = indexedDB.open('blecan', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kept');
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { base = null; no(r.error); };
  });
}
export async function keep(key, value) {
  const t = (await database()).transaction('kept', 'readwrite'), s = t.objectStore('kept');
  if (value === null) s.delete(key); else s.put(value, key);
  t.commit?.();                                     // now: the page may be about to close, and what is not committed is lost
  await new Promise((ok, no) => { t.oncomplete = ok; t.onerror = t.onabort = () => no(t.error); });
}
export async function kept(key) {
  const r = (await database()).transaction('kept').objectStore('kept').get(key);
  return await new Promise((ok, no) => { r.onsuccess = () => ok(r.result ?? null); r.onerror = () => no(r.error); });
}

// asks before the page is closed, while a recording would be lost
let leave = null;
export function guardLeave(on) {
  if (on && !leave) { leave = e => { e.preventDefault(); e.returnValue = ''; }; window.addEventListener('beforeunload', leave); }
  if (!on && leave) { window.removeEventListener('beforeunload', leave); leave = null; }
}

// a file the user keeps: the browser's download (on Android also the share sheet when asked for)
export async function save(name, bytes, share) {
  const file = new File([bytes], name, { type: 'application/octet-stream' });
  if (share && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return 'shared'; }
    catch (e) { if (e.name === 'AbortError') return 'cancelled'; }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  return 'saved';
}

export function canShareFiles() {
  try { return !!(navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.csv')] })); } catch { return false; }
}

// keeps the screen on (full-screen value); the browser drops the lock when the page is hidden, so it is asked
// again when the page is shown. Several can want it at a time; it ends with the last one.
let lock = null, want = false;
const wants = new Set();
export async function keepAwake(on, who) {
  if (on) wants.add(who); else wants.delete(who);
  want = on = wants.size > 0;
  try {
    if (on && 'wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); return true; }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { }
  return !!lock;
}
document.addEventListener('visibilitychange', () => { if (want && document.visibilityState === 'visible') keepAwake(true, [...wants][0]); });

// a button that is held down must not stay down when the page goes to the background
const hiddens = new Map();
let hiddenSeq = 0;
export function watchHidden(ref) {
  const id = ++hiddenSeq, f = () => { if (document.visibilityState !== 'visible') ref.invokeMethodAsync('OnHidden').catch(() => { }); };
  document.addEventListener('visibilitychange', f);
  hiddens.set(id, f);
  return id;
}
export function unwatchHidden(id) { document.removeEventListener('visibilitychange', hiddens.get(id)); hiddens.delete(id); }

export function fullscreen(on) {
  if (on && !document.fullscreenElement) document.documentElement.requestFullscreen?.();
  if (!on && document.fullscreenElement) document.exitFullscreen?.();
}

// virtual lists: tells .NET where the list is scrolled to (at most once a frame); stops when the list is gone
export function watchScroll(el, ref) {
  if (el._watch) el._watch();
  let pending = false, ro = null;
  const stop = () => { el.removeEventListener('scroll', on); ro?.disconnect(); el._watch = null; };
  const send = () => {
    pending = false;
    if (!el.isConnected) { stop(); return; }
    ref.invokeMethodAsync('OnScroll', el.scrollTop, el.clientHeight, el.scrollHeight - el.scrollTop - el.clientHeight < 4)
      .catch(stop);
  };
  const on = () => { if (!pending) { pending = true; requestAnimationFrame(send); } };
  el.addEventListener('scroll', on, { passive: true });
  ro = new ResizeObserver(on);
  ro.observe(el);
  el._watch = stop;
  on();
}

export function unwatchScroll(el) { if (el && el._watch) el._watch(); }

export function toBottom(el) { if (el) el.scrollTop = el.scrollHeight; }

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

// a device's QR code alone on a page, printed from a hidden frame (a popup would be blocked on phones)
export function printQr(svg, name, link) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
  document.body.appendChild(f);
  const esc = t => t.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const d = f.contentDocument;
  d.open();
  d.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + esc(name) + '</title><style>'
    + 'body{margin:0;font-family:system-ui,sans-serif;text-align:center;padding-top:20mm}'
    + 'svg{width:50mm;height:50mm}b{display:block;font-size:14pt;margin-top:4mm}p{font-size:8pt;color:#444;word-break:break-all;margin:2mm 20mm}'
    + '</style></head><body>' + svg + '<b>' + esc(name) + '</b><p>' + esc(link) + '</p></body></html>');
  d.close();
  setTimeout(() => {
    f.contentWindow.focus();
    f.contentWindow.print();
    setTimeout(() => f.remove(), 60000);
  }, 100);
}

export function ask(text) { return confirm(text); }

// statistics, cycle accuracy: one byte a cell (0 nothing, 1 normal, 2 late, 3 missing, 4 early, 5 not periodic); each row 3 px and a 1 px gap
const heatColours = [[0, 0, 0, 0], [69, 214, 174, 96], [240, 180, 76, 255], [255, 111, 124, 255], [82, 178, 238, 255], [142, 154, 169, 80]];
export function drawHeat(canvas, w, h, cells, ref) {
    canvas.width = w; canvas.height = h * 4;
    const ctx = canvas.getContext('2d'), img = ctx.createImageData(w, h * 4), d = img.data;
    for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
            const c = heatColours[cells[y * w + x]] || heatColours[0];
            for (let k = 0; k < 3; k++) { const i = ((y * 4 + k) * w + x) * 4; d[i] = c[0]; d[i + 1] = c[1]; d[i + 2] = c[2]; d[i + 3] = c[3]; }
        }
    ctx.putImageData(img, 0, 0);
    canvas._ref = ref;
    if (canvas._watched) return;
    canvas._watched = true;
    canvas.addEventListener('mousemove', e => {
        const b = canvas.getBoundingClientRect();
        canvas._ref.invokeMethodAsync('HeatAt', Math.floor((e.clientY - b.top) / b.height * canvas.height / 4), Math.floor((e.clientX - b.left) / b.width * canvas.width));
    });
    canvas.addEventListener('mouseleave', () => canvas._ref.invokeMethodAsync('HeatAt', -1, -1));
}
// A clock from a Web Worker for replay and PC-timed sending: a hidden page's own timers run a few times a second and
// after 5 minutes once a minute; a worker's keep their pace (about every 15 ms at the least while the page is hidden).
const clocks = new Map();
let clockSeq = 0;
export function startClock(ref, ms) {
  const id = ++clockSeq;
  const w = new Worker(URL.createObjectURL(new Blob([`setInterval(() => postMessage(0), ${ms | 0})`], { type: 'text/javascript' })));
  w.onmessage = () => { if (clocks.has(id)) ref.invokeMethod('OnTick'); };
  clocks.set(id, w);
  return id;
}
export function stopClock(id) {
  const w = clocks.get(id);
  if (w) { w.terminate(); clocks.delete(id); }
}
