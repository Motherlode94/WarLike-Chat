// Réunion à trois navigateurs : arrivée, vignettes, départ, retour après rechargement.
// Vrai gestionnaire Chat et SQLite en mémoire ; Server et Networks simulés ; micro et caméra factices.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const raw = new DatabaseSync(':memory:');
for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
  if (file !== '0001_chat.sql') raw.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
}
const db = {prepare(sql) { const s = raw.prepare(sql); let args = []; return {bind(...a) { args = a; return this; }, async first() { return s.get(...args) || null; }, async all() { return {results: s.all(...args)}; }, async run() { return {meta: {changes: Number(s.run(...args).changes)}}; }}; }};
const identities = ['Alice', 'Bob', 'Carol'].map((name, i) => ({id: 'u' + i, name, role: 'member', token: String.fromCharCode(65 + i).repeat(43)}));
const active = new Set();
const meetings = [{id: 'qa-room', title: 'Point QA', host_id: 'u0', created_at: 1, closed_at: null}];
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
    const path = new URL(req.url).pathname;
    if (path.endsWith('/chat-policy')) return Response.json({allowed: true});
    return Response.json({contacts: [], meetings});
  }},
};

const base = 'http://127.0.0.1:8765';
const browser = await chromium.launch({headless: true, channel: process.env.PW_CHANNEL || undefined, args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream']});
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
  const [alice, bob, carol] = pages;
  // Chaque vignette distante a reçu le son et l'image de son participant.
  const remotesReady = (page, count) => page.waitForFunction(n => {
    const videos = [...document.querySelectorAll('#tiles .tile:not(.self) video')];
    return videos.length === n && videos.every(v => v.srcObject && v.srcObject.getTracks().length === 2);
  }, count, {timeout: 40000});
  const names = page => page.locator('#tiles .tile:not(.self) .label').evaluateAll(labels => labels.map(l => l.textContent.replace(' · connexion…', '')).sort());

  // Depuis le chat : la réunion ouverte propose « Rejoindre ».
  await alice.locator('#meetingPanel summary').getByText('Réunions (1 ouverte)', {exact: true}).waitFor();   // annoncé sans déplier le panneau
  await alice.locator('#meetingPanel summary').click();
  await alice.locator('#meetingList article').filter({hasText: 'Point QA'}).getByRole('link', {name: 'Rejoindre'}).click();
  await alice.waitForURL('**/meeting.html?id=qa-room');
  await alice.locator('#meetingTitle').getByText('Point QA', {exact: true}).waitFor();
  await alice.locator('#join').click();
  await alice.locator('#tiles .tile.self').waitFor();
  await alice.locator('#meetingState').getByText(/Tu es seul pour le moment/).waitFor();

  // Bob puis Carol rejoignent : chacun voit les deux autres.
  for (const page of [bob, carol]) {
    await page.goto(base + '/meeting.html?id=qa-room');
    await page.locator('#join').click();
    await page.locator('#tiles .tile.self').waitFor();
  }
  for (const page of pages) await remotesReady(page, 2);
  assert.deepEqual(await names(alice), ['Bob', 'Carol']);
  assert.deepEqual(await names(bob), ['Alice', 'Carol']);
  assert.deepEqual(await names(carol), ['Alice', 'Bob']);
  assert.equal(await alice.locator('#headcount').innerText(), '3 participants');

  // Micro et caméra se coupent localement.
  await bob.locator('#muteMic').click();
  assert.equal(await bob.locator('#muteMic').innerText(), 'Activer le micro');
  assert.equal(await bob.evaluate(() => document.querySelector('.tile.self video').srcObject.getAudioTracks()[0].enabled), false);

  // Carol quitte : sa vignette disparaît chez les autres.
  await carol.locator('#leave').click();
  await carol.locator('#meetingState').getByText('Tu as quitté la réunion.').waitFor();
  for (const page of [alice, bob]) await remotesReady(page, 1);
  assert.deepEqual(await names(alice), ['Bob']);

  // Carol recharge la page et revient : les connexions sont rétablies avec elle.
  await carol.reload();
  await carol.locator('#join').click();
  for (const page of pages) await remotesReady(page, 2);
  assert.deepEqual(await names(carol), ['Alice', 'Bob']);

  // Micro refusé par le navigateur : une explication utile, et personne n'entre à moitié dans la salle.
  const refused = await bob.context().newPage();
  await refused.addInitScript(() => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); });
  await refused.goto(base + '/meeting.html?id=qa-room');
  await refused.locator('#join').click();
  await refused.locator('#meetingState').getByText(/^Accès au micro refusé/).waitFor();
  assert.equal(await refused.locator('#tiles').isVisible(), false);
  assert.equal(await refused.locator('#join').isEnabled(), true, 'joining can be tried again');
  await refused.close();

  // Une réunion inconnue ou terminée ne propose pas d'entrer.
  meetings[0].closed_at = Date.now();
  const late = await bob.context().newPage();
  await late.goto(base + '/meeting.html?id=qa-room');
  await late.locator('#meetingState').getByText('Cette réunion est terminée.').waitFor();
  assert.equal(await late.locator('#join').isVisible(), false);
  await late.close();

  const connected = await Promise.all(pages.map(page => page.locator('#tiles .tile:not(.self) .label').evaluateAll(labels => labels.filter(l => !l.textContent.includes('connexion')).length)));
  assert.deepEqual(errors, []);
  console.log('PASS: three-party meeting, join from the chat, leave, rejoin after reload (media links established: ' + connected.join('/') + ' of 2 each)');
} finally {
  await browser.close();
  raw.close();
}
