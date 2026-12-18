// Web Bluetooth side of WebBleTransport: picks a BLE-CAN tool, opens the data pipe and passes the
// notification bytes to .NET. One connection per page. The device picked last is kept, so the page can connect to
// it again without the browser's list (firmware update, reconnect after a restart).
let gatt = null, rx = null, tx = null, sink = null, device = null, known = null, gen = 0;

function onValue(e) {
  const v = e.target.value;
  if (sink) sink.invokeMethod('OnData', new Uint8Array(v.buffer, v.byteOffset, v.byteLength));
}

let onGone = null;                          // the handler of the current connection

// A hidden page's timers run once a minute after 5 minutes; a worker's do not. Its tick keeps the device's host
// timeout (3 s) from expiring while the page is in the background.
let beat = null;
function startBeat() {
  if (beat) return;
  beat = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 1000)'], { type: 'text/javascript' })));
  beat.onmessage = () => { if (sink) sink.invokeMethod('OnBeat'); };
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
  let timer = null, t = null, late = false;
  const steps = async () => {
    // right after a disconnect Windows may hand back the old link, which then goes: connect again
    let g = null, svc = null;
    for (let i = 0; !svc; i++) {
      g = await d.gatt.connect();
      if (late || mine !== gen) throw new Error('AbortError: connection replaced');
      try { svc = await g.getPrimaryService(service); }
      catch (e) {
        if (i >= 5 || late) throw e;
        await new Promise(r => setTimeout(r, g.connected ? 300 : 600));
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
      timer = setTimeout(() => { late = true; no(new Error('TimeoutError: no connection within ' + ms + ' ms')); }, ms);
    })]);
    clearTimeout(timer);
    gatt = g; tx = t; rx = r; sink = dotnet;
    startBeat();
    onGone = () => {
      if (mine !== gen || d.gatt.connected) return;
      const s = sink;
      gatt = rx = tx = sink = null;
      if (s) s.invokeMethodAsync('OnGone', 'link lost');
    };
    d.addEventListener('gattserverdisconnected', onGone);
    if (!d.gatt.connected) throw new Error('NetworkError: link lost while opening');
  } catch (e) {
    clearTimeout(timer);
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

export function disconnect(which) {
  if (which !== gen) return;                // an older connection: already replaced
  const d = device;
  if (tx) tx.removeEventListener('characteristicvaluechanged', onValue);
  if (d && onGone) d.removeEventListener('gattserverdisconnected', onGone);
  gatt = rx = tx = sink = device = onGone = null;
  if (d) d.gatt.disconnect();               // also ends a connect in progress
}

// PBKDF2-HMAC-SHA256 with the browser's Web Crypto (DeviceKey.FromPasswordAsync); 32 bytes.
export async function pbkdf2(password, salt, rounds) {
  const k = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, k, 256);
  return new Uint8Array(bits);
}

