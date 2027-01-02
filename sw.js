/* LIFE·RPG: die App startet immer sofort aus dem Speicher, eine neue Version wird im Hintergrund geholt und gilt ab dem naechsten Start (die offene App erfaehrt es sofort) */
const CACHE = 'liferpg-v4'; /* gleicher Name wie frueher: beim Wechsel geht nichts verloren */
const IDX = './index.html', DEVP = './dev.html', MORE = ['./manifest.json', './icon-192.png', './icon-512.png'];
/* Nur eine vollstaendige Fassung der App kommt in den Speicher: keine Anmeldeseite eines WLANs, keine abgebrochene Datei */
const buildOf = t => { const m = /name="build" content="(\d{12})"/.exec(t.slice(0, 2000)); return m && /<\/html>\s*$/.test(t.slice(-200)) ? m[1] : ''; };
const keep = async (key, r) => { const t = await r.text(), b = buildOf(t); if (!b) throw new Error('unvollstaendig'); const h = { 'Content-Type': 'text/html; charset=utf-8' }; for (const k of ['etag', 'last-modified']) { const v = r.headers.get(k); if (v) h[k] = v; } await (await caches.open(CACHE)).put(key, new Response(t, { headers: h })); return b; };
const stored = key => caches.match(key);
/* Liegt online eine andere Fassung? Fragt mit der Kennung der gespeicherten: unveraendert kostet es nur ein paar Bytes. Ergebnis: neue Baunummer oder '' */
const busy = {};
const upd = key => busy[key] || (busy[key] = (async () => {
  const o = await stored(key), tag = o && o.headers.get('etag'), lm = o && o.headers.get('last-modified');
  const r = await fetch(key, tag ? { cache: 'no-store', headers: { 'If-None-Match': tag } } : lm ? { cache: 'no-store', headers: { 'If-Modified-Since': lm } } : { cache: 'no-cache' });
  if (r.status !== 200 || (tag && r.headers.get('etag') === tag)) return '';
  return keep(key, r);
})().finally(() => { delete busy[key]; }));
const tell = b => b && self.clients.matchAll({ type: 'window' }).then(L => L.forEach(c => c.postMessage({ type: 'neu', b })));
self.addEventListener('install', e => { self.skipWaiting(); e.waitUntil((async () => {
  const c = await caches.open(CACHE), o = await c.match(IDX);
  /* Umstieg von einem aelteren Service Worker: seine Kopie kann hinterherhinken, darum gleich nachsehen (meist unveraendert). Neu: die eben geladene Seite wenn moeglich ohne zweiten Download uebernehmen */
  if (o && buildOf(await o.text())) await upd(IDX).catch(() => {});
  else await fetch('./', { cache: 'force-cache' }).then(r => r.status === 200 && keep(IDX, r)).catch(() => c.delete(IDX));
  await Promise.all(MORE.map(u => c.match(u).then(x => x || c.add(u)).catch(() => {})));
})().catch(() => {})); });
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('liferpg') && n !== CACHE).map(n => caches.delete(n)))).then(() => caches.open(CACHE)).then(c => c.delete('./')).then(() => self.clients.claim())));
/* Noch nichts gespeichert: Antwort direkt durchreichen und nebenbei ablegen */
const first = (e, key, url) => { const n = fetch(new Request(url, { cache: 'no-cache' })), c = n.then(r => r.status === 200 ? r.clone() : null); e.waitUntil(c.then(r => r && keep(key, r)).catch(() => {})); return n.catch(() => Response.error()); };
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url), nav = e.request.mode === 'navigate';
  if (e.request.method !== 'GET' || u.origin !== location.origin || e.request.headers.has('range') || u.pathname.endsWith('.bin')) return; /* .bin: Bilder der Anleitungen, speichert die App selbst */
  if (nav) {
    const dev = /\/dev\.html$/.test(u.pathname); if (!dev && !/\/(index\.html)?$/.test(u.pathname)) return;
    if (!dev) { /* Zuerst der Speicher, dann im Hintergrund nachsehen */
      const s = stored(IDX); e.respondWith(s.then(r => r || first(e, IDX, u.href)));
      return e.waitUntil(s.then(r => r && upd(IDX).then(tell)).catch(() => {}));
    }
    /* Werkstatt: immer die neuste Fassung, hoechstens 4 Sekunden warten */
    return e.respondWith(stored(DEVP).then(s => s ? Promise.race([upd(DEVP), new Promise(r => setTimeout(r, 4000))]).catch(() => {}).then(() => stored(DEVP)).then(r => r || s) : first(e, DEVP, u.href)));
  }
  const save = r => { if (r.status === 200) { const c = r.clone(); e.waitUntil(caches.open(CACHE).then(x => x.put(e.request, c)).catch(() => {})); } return r; };
  /* a/<Kennung>: Name aus dem Inhalt, aendert sich nie */
  if (/\/a\/[0-9a-f]{16}\.\w+$/.test(u.pathname)) return e.respondWith(stored(e.request).then(s => s || fetch(e.request).then(save)));
  /* Alles andere (config.json, Musik …): zuerst das Netz. Haengt es oder ist der Server gestoert, nach 4 Sekunden der Speicher */
  const net = fetch(e.request).then(r => r.status >= 500 ? stored(e.request).then(s => s || r) : save(r));
  e.respondWith(Promise.race([net, new Promise(r => setTimeout(() => stored(e.request).then(s => s && r(s)), 4000))]).catch(() => stored(e.request).then(s => s || Response.error())));
  e.waitUntil(net.catch(() => {}));
});
self.addEventListener('notificationclick', e => { e.notification.close(); e.waitUntil(clients.matchAll({ type: 'window' }).then(cl => { for (const c of cl) if ('focus' in c) return c.focus(); if (clients.openWindow) return clients.openWindow('./'); })); });
/* Pausentimer: laeuft hier weiter, auch wenn Chrome die App im Hintergrund schlafen legt (bis rund 5 Minuten) */
let job = null;
const stopJob = () => { if (job) { clearTimeout(job.t); job.done(); job = null; } };
self.addEventListener('message', e => {
  const m = e.data || {};
  /* Neue Fassung jetzt holen: sofort bestaetigen, dann melden, wenn sie gespeichert ist */
  if (m.type === 'upd') { const p = e.ports[0], k = m.dev ? DEVP : IDX; if (!p) return; p.postMessage('wart'); return e.waitUntil(upd(k).catch(() => '').then(() => p.postMessage('ok'))); }
  if (m.type === 'rest-cancel') return stopJob();
  if (m.type !== 'rest') return;
  stopJob();
  e.waitUntil(new Promise(done => {
    const t = setTimeout(() => { job = null; self.registration.showNotification(m.title, m.opts).then(done, done); }, Math.max(0, m.endsAt - Date.now()));
    job = { t, done };
  }));
});
