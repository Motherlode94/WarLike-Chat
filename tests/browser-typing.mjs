// Indicateur « est en train d'écrire » entre deux navigateurs.
// Vrai gestionnaire Chat et SQLite en mémoire ; Server et Networks simulés.
import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const raw = new DatabaseSync(':memory:');
for (const name of ['0002_warlike_chat', '0003_private_chat', '0004_calls', '0005_availability', '0006_removed_index', '0007_reactions', '0008_typing']) raw.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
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
const browser = await chromium.launch({headless: true, channel: process.env.PW_CHANNEL || undefined});
try {
  const pages = [], errors = [];
  for (const u of identities) {
    const ctx = await browser.newContext();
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

  // Alice écrit dans le canal général : Bob le voit, pas Alice elle-même.
  assert.equal(await bob.locator('#typing').innerText(), '');
  await alice.locator('#message').pressSequentially('Je prépare la réponse');
  await bob.locator('#typing').getByText('Alice est en train d’écrire…', {exact: true}).waitFor({timeout: 10000});
  assert.equal(await alice.locator('#typing').innerText(), '');

  // Dans un autre canal, rien n'est affiché.
  await bob.locator('#roomList button').filter({hasText: 'gaming'}).click();
  await bob.locator('#typing:empty').waitFor();
  await alice.waitForTimeout(3200);   // au-delà de l'intervalle d'envoi : la suite de la saisie relance le signal
  await alice.locator('#message').pressSequentially(' vite');
  await bob.locator('#roomList button').filter({hasText: 'général'}).click();
  await bob.locator('#typing').getByText('Alice est en train d’écrire…', {exact: true}).waitFor({timeout: 10000});

  // L'envoi efface l'indicateur en même temps que le message arrive.
  await alice.locator('#message').press('Enter');
  await bob.locator('#feed').getByText('Je prépare la réponse vite', {exact: true}).waitFor();
  await bob.locator('#typing:empty').waitFor({timeout: 10000});
  assert.equal(raw.prepare('SELECT COUNT(*) AS n FROM chat_typing').get().n, 0);
  assert.deepEqual(errors, []);
  console.log('PASS: typing indicator shown to others, scoped to the conversation, cleared on send');
} finally {
  await browser.close();
  raw.close();
}
