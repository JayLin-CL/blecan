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
// again when the page is shown
let lock = null, want = false;
export async function keepAwake(on) {
  want = on;
  try {
    if (on && 'wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => { lock = null; }); return true; }
    if (!on && lock) { await lock.release(); lock = null; }
  } catch { }
  return !!lock;
}
document.addEventListener('visibilitychange', () => { if (want && document.visibilityState === 'visible') keepAwake(true); });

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
