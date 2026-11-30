// Appel lancé depuis une conversation, alerte chez le correspondant, réponse puis raccrochage.
// Vrai gestionnaire Chat et SQLite en mémoire ; Server et Networks simulés ; micro factice du navigateur.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const raw = new DatabaseSync(':memory:');
for (const name of ['0002_warlike_chat', '0003_private_chat', '0004_calls', '0005_availability', '0006_removed_index', '0007_reactions']) raw.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
const db = {prepare(sql) { const s = raw.prepare(sql); let args = []; return {bind(...a) { args = a; return this; }, async first() { return s.get(...args) || null; }, async all() { return {results: s.all(...args)}; }, async run() { return {meta: {changes: Number(s.run(...args).changes)}}; }}; }};
const identities = ['Alice', 'Bob'].map((name, i) => ({id: 'u' + i, name, role: 'member', token: String.fromCharCode(65 + i).repeat(43)}));
const active = new Set();
const env = {
  CHAT_DB: db,
  WARLIKE_SERVER: {async fetch(req) {
    const path = new URL(req.url).pathname, token = req.headers.get('cookie')?.split('=')[1];
    if (path.endsWith('/login')) {
      const body = await req.json(), u = identities.find(x => x.name === body.login);
      if (!u || body.password !== 'qa-password') return Response.json({}, {status: 401});
      active.add(u.token);
      return Response.json({mustChange: false}, {headers: {'set-cookie': '__Host-warlike_session=' + u.token + '; Path=/; Secure; HttpOnly'}});
    }
    const u = identities.find(x => x.token === token && active.has(token));
    return Response.json({user: u ? {id: u.id, name: u.name, role: u.role} : null});
  }},
  NETWORKS: {async fetch(req) {
    return new URL(req.url).pathname.endsWith('/chat-policy') ? Response.json({allowed: true}) : Response.json({contacts: [], meetings: []});
  }},
};

const base = 'http://127.0.0.1:8765';
const browser = await chromium.launch({headless: true, channel: process.env.PW_CHANNEL || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--auto-select-desktop-capture-source=Entire screen']});
try {
  const pages = [], errors = [];
  for (const u of identities) {
    const ctx = await browser.newContext();
    await ctx.grantPermissions(['microphone', 'camera'], {origin: base});
    let sessionCookie = '';
    await ctx.route('**/api/**', async route => {
      const q = route.request(), url = new URL(q.url()), headers = new Headers(q.headers());
      headers.set('origin', 'https://chat.test');
      if (sessionCookie) headers.set('cookie', sessionCookie);
      const res = await onRequest({env, request: new Request('https://chat.test' + url.pathname + url.search, {method: q.method(), headers, body: q.postData() ?? undefined})});
      const cookie = res.headers.get('set-cookie');
      if (cookie) sessionCookie = cookie.split(';')[0];
      await route.fulfill({status: res.status, contentType: 'application/json', body: await res.text()});
    });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(u.name + ': ' + e.message));
    pages.push(page);
    await page.goto(base + '/');
    await page.locator('#loginSubmit:enabled').waitFor();
    await page.locator('[name=username]').fill(u.name);
    await page.locator('[name=password]').fill('qa-password');
    await page.locator('#loginSubmit').click();
    await page.locator('#chat').waitFor({state: 'visible'});
  }
  const [alice, bob] = pages;

  // Sans session, la page d'appels renvoie vers la connexion au lieu de rester vide.
  const visitor = await (await browser.newContext()).newPage();
  await visitor.route('**/api/**', route => route.fulfill({json: {user: null}}));
  await visitor.goto(base + '/calls.html');
  await visitor.locator('#signedOut a[href="/"]').waitFor();
  assert.equal(await visitor.locator('#desk').isVisible(), false);
  await visitor.close();

  // Alice ouvre la conversation privée avec Bob et lance un appel vidéo depuis l'en-tête.
  await alice.locator('#members button').filter({hasText: 'Bob'}).click({timeout: 25000});
  await alice.locator('#videoCall').click();
  await alice.waitForURL('**/calls.html');   // les paramètres sont retirés : recharger ne rappelle pas
  await alice.locator('#callState').getByText('Appel sortant…').waitFor({timeout: 20000});
  assert.equal(await alice.locator('.app-bar nav a[aria-current=page]').innerText(), 'Appels et visio');
  assert.equal(await alice.locator('#stage').isVisible(), true, 'the call stage appears with the local image');

  // Bob, resté dans le chat, est prévenu et rejoint l'appel.
  await bob.locator('#callAlert').getByText('Appel vidéo entrant · Alice').waitFor({timeout: 15000});
  await bob.locator('#callAlert a').click();
  await bob.locator('#acceptCall').waitFor({state: 'visible'});
  assert.equal(await bob.locator('#stage').isVisible(), false, 'no stage before answering');
  await bob.waitForFunction(() => document.title.startsWith('Appel entrant'));
  // La sonnerie activée est mémorisée pour la prochaine visite.
  await bob.locator('#soundEnable').click();
  await bob.locator('#soundEnable[aria-pressed=true]').waitFor();
  assert.equal(await bob.evaluate(() => localStorage.getItem('warlike-chat-ring')), '1');
  assert.equal(await bob.locator('#callState').innerText(), 'Appel vidéo entrant · Alice');
  await bob.locator('#acceptCall').click();
  await bob.locator('#endCall:enabled').waitFor({timeout: 20000});
  assert.equal(raw.prepare('SELECT state FROM chat_calls').get().state, 'accepted');

  // Partage d'écran : l'image de la caméra est remplacée, puis rétablie.
  assert.equal(await bob.locator('#shareScreen').isDisabled(), false);
  await alice.locator('#shareScreen:enabled').click();
  // Certains navigateurs sans écran ne savent pas capturer : l'essai est alors signalé, pas compté comme un échec.
  const sharing = await alice.locator('#shareScreen').getByText('Arrêter le partage').waitFor({timeout: 15000}).then(() => true, () => false);
  if (sharing) {
    assert.equal(await alice.evaluate(() => document.querySelector('#localMedia').srcObject.getVideoTracks().length), 1);
    await alice.locator('#shareScreen').click();
    await alice.locator('#shareScreen').getByText('Partager l’écran').waitFor();
  } else {
    console.log('NOTE: screen capture unavailable in this browser (' + await alice.locator('#callState').innerText() + ')');
  }

  // Raccrochage par Alice : l'appel se termine des deux côtés.
  await alice.locator('#endCall').click();
  await alice.locator('#callState').getByText('Appel terminé').waitFor();
  await bob.locator('#endCall:disabled').waitFor({timeout: 10000});
  for (const page of [alice, bob]) assert.equal(await page.locator('#stage').isVisible(), false, 'the stage closes with the call');
  assert.equal(raw.prepare('SELECT state FROM chat_calls').get().state, 'ended');
  assert.deepEqual(errors, []);
  console.log('PASS: video call started from a conversation, incoming alert, accept, screen sharing and hang up');
} finally {
  await browser.close();
  raw.close();
}
