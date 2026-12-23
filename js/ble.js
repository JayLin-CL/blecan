// Web Bluetooth side of WebBleTransport: picks a BLE-CAN tool, opens the data pipe and passes the
// notification bytes to .NET. One connection per page. The device picked last is kept, so the page can connect to
// it again without the browser's list (firmware update, reconnect after a restart).
let gatt = null, rx = null, tx = null, sink = null, device = null, known = null, gen = 0;

function onValue(e) {
  const v = e.target.value;
  if (sink) sink.invokeMethod('OnData', new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
}

let onGone = null;                          // the handler of the current connection

// A hidden page's timers run once a second, after 5 minutes once a minute; a worker's do not. While the page has to do with
// a device a worker's clock keeps the device's host timeout (3 s) from expiring, and in a hidden page it also wakes what
// waits: the steps here (later) and those of .NET, whose timers and asynchronous steps go through the page's timers too.
let clock = null, beatAt = 0, release = null;
const waits = new Set();
function startClock() {
  if (clock) return;
  clock = new Worker(URL.createObjectURL(new Blob(['let t; onmessage = e => { clearInterval(t); t = setInterval(() => postMessage(0), e.data); }'], { type: 'text/javascript' })));
  clock.onmessage = tick;
  setRate();
  navigator.locks?.request('blecan.device', () => new Promise(r => { release = r; }));       // the browser does not freeze a page that holds a lock
}
function setRate() { clock?.postMessage(document.hidden ? 50 : 1000); }
document.addEventListener('visibilitychange', setRate);
function tick() {
  const now = performance.now();
  if (now >= beatAt) { beatAt = now + 990; if (sink) sink.invokeMethod('OnBeat'); }
  for (const w of [...waits]) if (now >= w.at) w.go();
  if (!document.hidden) return;
  const net = globalThis.Blazor?.runtime?.Module;
  if (net?._mono_wasm_execute_timer && net._mono_background_exec) { net._mono_wasm_execute_timer(); net._mono_background_exec(); }
}
// setTimeout that keeps its time in a hidden page; the result cancels it
export function later(ms, go) {
  const w = { at: performance.now() + ms, go: () => { end(); go(); } }, id = setTimeout(() => w.go(), ms);
  const end = () => { clearTimeout(id); waits.delete(w); };
  waits.add(w);
  return end;
}

// The page has to do with a device (connected, or waited for), or not any more.
export function pace(on) {
  if (on) startClock();
  else if (clock) { clock.terminate(); clock = null; release?.(); release = null; }
}

export function supported() {
  return !!(navigator.bluetooth && window.isSecureContext);
}

// only: a device name (the page was opened from a device's link); the list then holds that device alone
export async function connect(dotnet, service, txUuid, rxUuid, only) {
  const d = await navigator.bluetooth.requestDevice({
    filters: only ? [{ name: only }] : [{ services: [service] }, { namePrefix: 'BLECAN' }],
    optionalServices: [service],
  });
  known = d;
  return await open(d, dotnet, service, txUuid, rxUuid, 0);
}

// The device picked last, again; gives up after timeoutMs (a connect to a device that is not advertising does not
// end by itself).
export async function reconnect(dotnet, service, txUuid, rxUuid, timeoutMs) {
  if (!known) throw new Error('NotFoundError: no device picked yet');
  return await open(known, dotnet, service, txUuid, rxUuid, timeoutMs);
}

export function knownName() {
  return known ? (known.name || '?') : '';
}

// Returns { name, gen }: gen tells disconnect() which connection the caller owns. The page state is set only once
// the connection is complete; a disconnect event that arrives late from an earlier connection is ignored. Every
// step can hang (connect, service discovery, notifications), so the whole open has one deadline.
async function open(d, dotnet, service, txUuid, rxUuid, timeoutMs) {
  disconnect(gen);
  const mine = ++gen;
  device = d;
  const ms = timeoutMs > 0 ? timeoutMs : 20000;
  let stop = () => { }, t = null, late = false;
  const steps = async () => {
    // right after a disconnect Windows may hand back the old link, which then goes: connect again
    let g = null, svc = null;
    for (let i = 0; !svc; i++) {
      g = await d.gatt.connect();
      if (late || mine !== gen) throw new Error('AbortError: connection replaced');
      try { svc = await g.getPrimaryService(service); }
      catch (e) {
        if (i >= 5 || late) throw e;
        await new Promise(r => later(g.connected ? 300 : 600, r));
      }
    }
    t = await svc.getCharacteristic(txUuid);
    const r = await svc.getCharacteristic(rxUuid);
    t.addEventListener('characteristicvaluechanged', onValue);
    await t.startNotifications();
    if (late || mine !== gen) throw new Error('AbortError: connection replaced');
    return [g, r];
  };
  try {
    const [g, r] = await Promise.race([steps(), new Promise((_, no) => {
      stop = later(ms, () => { late = true; no(new Error('TimeoutError: no connection within ' + ms + ' ms')); });
    })]);
    stop();
    clearOut();
    gatt = g; tx = t; rx = r; sink = dotnet;
    startClock();
    onGone = () => {
      if (mine !== gen || d.gatt.connected) return;
      const s = sink;
      gatt = rx = tx = sink = null;
      clearOut();
      if (s) s.invokeMethodAsync('OnGone', 'link lost');
    };
    d.addEventListener('gattserverdisconnected', onGone);
    if (!d.gatt.connected) throw new Error('NetworkError: link lost while opening');
  } catch (e) {
    stop();
    late = true;
    if (t) t.removeEventListener('characteristicvaluechanged', onValue);
    if (mine === gen) {
      if (onGone) d.removeEventListener('gattserverdisconnected', onGone);
      gatt = rx = tx = sink = device = onGone = null;
      d.gatt.disconnect();                  // also ends a step in progress
    }
    throw e;
  }
  return { name: d.name || '', gen: mine };
}

export async function write(bytes) {
  if (!rx || !gatt || !gatt.connected) throw new Error('NetworkError: link lost');
  await rx.writeValueWithoutResponse(bytes);
}

// Write queue: .NET hands over each message at once (send) and this side writes them one after another, joined into
// full-size writes; a message may straddle two. The next write starts from the previous one's promise, which a hidden
// page does not hold back, while .NET's own continuations would wait for the browser's slowed timers.
let outq = [], outHead = 0, outLen = 0, pumping = false, maxWrite = 244, outGen = 0;

export function send(which, bytes) {
  if (which !== gen || !rx) return;         // an older connection, or none: the device object fails its requests on its own
  outq.push(bytes);
  outLen += bytes.length;
  if (!pumping) pump(outGen);
}

function take(n) {
  const buf = new Uint8Array(n);
  let k = 0;
  while (k < n) {
    const head = outq[0], m = Math.min(head.length - outHead, n - k);
    buf.set(head.subarray(outHead, outHead + m), k);
    k += m; outHead += m;
    if (outHead === head.length) { outq.shift(); outHead = 0; }
  }
  outLen -= n;
  return buf;
}

async function pump(mine) {
  pumping = true;
  try {
    while (outLen > 0 && mine === outGen) {
      if (!rx || !gatt || !gatt.connected) throw new Error('NetworkError: link lost');
      const buf = take(Math.min(maxWrite, outLen));
      try { await rx.writeValueWithoutResponse(buf); }
      catch (e) {
        if (buf.length <= 20 || String(e).includes('NetworkError')) throw e;
        maxWrite = 20;                      // the browser refused the size: the minimum ATT payload always goes
        for (let i = 0; i < buf.length && mine === outGen; i += 20)
          await rx.writeValueWithoutResponse(buf.subarray(i, i + 20));
      }
    }
  } catch (e) {
    if (mine === outGen) {
      const s = sink;
      clearOut();
      if (s) s.invokeMethodAsync('OnWriteFailed', String(e && e.message || e));
    }
  } finally {
    if (mine === outGen) pumping = false;
  }
}

function clearOut() {
  outq = []; outHead = 0; outLen = 0; pumping = false; outGen++;
}

export function disconnect(which) {
  if (which !== gen) return;                // an older connection: already replaced
  const d = device;
  if (tx) tx.removeEventListener('characteristicvaluechanged', onValue);
  if (d && onGone) d.removeEventListener('gattserverdisconnected', onGone);
  gatt = rx = tx = sink = device = onGone = null;
  clearOut();
  if (d) d.gatt.disconnect();               // also ends a connect in progress
}

// PBKDF2-HMAC-SHA256 with the browser's Web Crypto (DeviceKey.FromPasswordAsync); 32 bytes.
export async function pbkdf2(password, salt, rounds) {
  const k = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, k, 256);
  return new Uint8Array(bits);
}

