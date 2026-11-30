import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const ALL = ['0002_warlike_chat', '0003_private_chat', '0004_calls', '0005_availability', '0006_removed_index', '0007_reactions', '0008_typing'];
const users = {A: {id: 'u1', name: 'Alice'}, B: {id: 'u2', name: 'Bob'}, C: {id: 'u3', name: 'Carol'}};
const cookie = letter => '__Host-warlike_chat=' + letter.repeat(43);

function setup(migrations = ALL) {
  const raw = new DatabaseSync(':memory:');
  for (const name of migrations) raw.exec(readFileSync(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8'));
  const db = {prepare(sql) {
    const s = raw.prepare(sql);
    let args = [];
    return {bind(...a) { args = a; return this; }, async first() { return s.get(...args) || null; }, async all() { return {results: s.all(...args)}; }, async run() { return {meta: {changes: Number(s.run(...args).changes)}}; }};
  }};
  const state = {allowed: true};
  const env = {
    CHAT_DB: db,
    WARLIKE_SERVER: {async fetch(req) {
      const u = users[(req.headers.get('cookie') || '').split('=')[1]?.[0]];
      return Response.json({user: u ? {...u, role: 'member'} : null});
    }},
    NETWORKS: {async fetch() { return Response.json({allowed: state.allowed}); }},
  };
  const origin = 'https://chat.example';
  const get = (path, who) => onRequest({env, request: new Request(origin + '/api/' + path, {headers: {cookie: cookie(who)}})});
  const post = (path, body, who) => onRequest({env, request: new Request(origin + '/api/' + path, {method: 'POST', headers: {origin, 'content-type': 'application/json', ...(who ? {cookie: cookie(who)} : {})}, body: JSON.stringify(body)})});
  const typing = async (who, room = 'general') => (await (await get('messages?room=' + room, who)).json()).typing;
  return {raw, state, get, post, typing};
}

test('others see who is typing, never themselves, and sending clears it', async () => {
  const t = setup();
  try {
    assert.deepEqual(await t.typing('A'), []);
    assert.equal((await t.post('typing', {room: 'general'}, 'B')).status, 200);
    assert.deepEqual(await t.typing('A'), ['Bob']);
    assert.deepEqual(await t.typing('B'), [], 'the typist does not see their own indicator');
    assert.deepEqual(await t.typing('A', 'gaming'), [], 'typing is per conversation');
    assert.equal((await t.post('typing', {room: 'general'}, 'C')).status, 200);
    assert.deepEqual((await t.typing('A')).sort(), ['Bob', 'Carol']);
    assert.equal((await t.post('messages', {room: 'general', text: 'envoyé'}, 'B')).status, 201);
    assert.deepEqual(await t.typing('A'), ['Carol']);
  } finally { t.raw.close(); }
});

test('the indicator expires and writes are throttled', async () => {
  const t = setup();
  try {
    await t.post('typing', {room: 'general'}, 'B');
    const first = t.raw.prepare('SELECT at FROM chat_typing').get().at;
    await t.post('typing', {room: 'general'}, 'B');
    assert.equal(t.raw.prepare('SELECT at FROM chat_typing').get().at, first, 'a second signal within two seconds is not rewritten');
    t.raw.exec('UPDATE chat_typing SET at=at-7000');
    assert.deepEqual(await t.typing('A'), [], 'older than six seconds');
    await t.post('typing', {room: 'general'}, 'B');
    assert.deepEqual(await t.typing('A'), ['Bob']);
    assert.equal(t.raw.prepare('SELECT COUNT(*) AS n FROM chat_typing').get().n, 1);
  } finally { t.raw.close(); }
});

test('typing respects sign-in, room access and the private policy', async () => {
  const t = setup();
  try {
    assert.equal((await t.post('typing', {room: 'general'})).status, 401);
    assert.equal((await t.post('typing', {room: 'Bad Room'}, 'A')).status, 400);
    for (const who of ['A', 'B', 'C']) await t.get('members', who);
    const {room} = await (await t.post('direct', {member: 'u2'}, 'A')).json();
    assert.equal((await t.post('typing', {room}, 'C')).status, 404, 'outsiders cannot signal in a private conversation');
    assert.equal((await t.post('typing', {room}, 'A')).status, 200);
    assert.deepEqual(await t.typing('B', room), ['Alice']);
    t.raw.exec('DELETE FROM chat_typing');
    t.state.allowed = false;
    assert.equal((await t.post('typing', {room}, 'A')).status, 403);
    assert.deepEqual(await t.typing('B', room), []);
  } finally { t.raw.close(); }
});

test('without the typing table, messages still work and the indicator stays empty', async () => {
  const t = setup(ALL.filter(name => name !== '0008_typing'));
  try {
    assert.equal((await t.post('messages', {room: 'general', text: 'bonjour'}, 'A')).status, 201);
    const data = await (await t.get('messages?room=general', 'B')).json();
    assert.equal(data.messages.length, 1);
    assert.deepEqual(data.typing, []);
    assert.equal((await t.post('typing', {room: 'general'}, 'B')).status, 503);
  } finally { t.raw.close(); }
});
