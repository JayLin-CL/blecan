// The time of the network (idea 102). A page cannot ask a time server itself: BleCanWeb.exe does it for a page from this
// computer; else the Date header of the site tells the time of its server.
// Every answer: at = performance.now() of a moment, utc = the time then (ms since 1970), delay = ms it is certain to half of.
import { later } from './ble.js';

export const now = () => performance.now();

export async function netTime() {
  return ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) ? await byHost() : await byHeader(document.baseURI);
}

// POST: the service worker keeps what GET brings, and an old time is worse than none
async function byHost() {
  const ask = async what => {
    const r = await fetch(what, { method: 'POST', cache: 'no-store' });
    const text = await r.text();
    if (!r.ok || !/^\d+\.?\d* \d/.test(text)) throw new Error(r.status === 503 ? text : 'no time server behind this page');
    return text;
  };
  await ask('time?ask');                                   // it asks the time servers now, which takes a moment
  let best = null;
  for (let i = 0; i < 4; i++) {
    const t1 = now(), [utc, delay, source] = (await ask('time')).split(' '), t2 = now();
    if (!best || t2 - t1 < best.way) best = { way: t2 - t1, at: (t1 + t2) / 2, utc: +utc, delay: +delay + t2 - t1, source };
  }
  return best;
}

// The header has whole seconds. When it says S, the time of the server was S to S + 1 s at some moment between question and
// answer. Asked again just when the next second is expected to begin there, half of what is in doubt goes each time, until only
// the way there and back is left.
export async function byHeader(url) {
  const source = new URL(url).hostname;
  let lo = -Infinity, hi = Infinity, way = Infinity;       // utc - now(), ms
  for (let i = 0; i < 12; i++) {
    if (i > 0) {
      const there = now() + way / 2 + (lo + hi) / 2;
      await new Promise(r => later(1000 - there % 1000, r));
    }
    const t1 = now(), r = await fetch(url, { method: 'HEAD', cache: 'no-store' }), t2 = now();
    const s = Date.parse(r.headers.get('date'));
    if (!(s > 0)) throw new Error('the server does not say its time');
    way = Math.min(way, t2 - t1);
    lo = Math.max(lo, s - t2);
    hi = Math.min(hi, s + 1000 - t1);
    if (hi < lo) throw new Error('the servers do not agree on the time');
    if (hi - lo < way * 1.3) break;
  }
  const at = now();
  return { at, utc: at + (lo + hi) / 2, delay: hi - lo, source };
}
