import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync, readdirSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const users = Object.fromEntries('ABCDEF'.split('').map((letter, i) => [letter, {id: 'u' + (i + 1), name: ['Alice', 'Bob', 'Carol', 'David', 'Emma', 'Farid'][i]}]));
const cookie = letter => '__Host-warlike_chat=' + letter.repeat(43);

function setup() {
  const raw = new DatabaseSync(':memory:');
  for (const file of readdirSync(new URL('../migrations/', import.meta.url)).sort()) {
    if (file !== '0001_chat.sql') raw.exec(readFileSync(new URL('../migrations/' + file, import.meta.url), 'utf8'));
  }
  const db = {prepare(sql) {
    const s = raw.prepare(sql);
    let args = [];
    return {bind(...a) { args = a; return this; }, async first() { return s.get(...args) || null; }, async all() { return {results: s.all(...args)}; }, async run() { return {meta: {changes: Number(s.run(...args).changes)}}; }};
  }};
  // Networks : une réunion ouverte (Alice hôte ; Bob, Carol, David, Emma invités) et une réunion terminée. Farid n'est invité nulle part.
  const meetings = [
    {id: 'weekly', title: 'Point hebdo', host_id: 'u1', closed_at: null, members: ['u1', 'u2', 'u3', 'u4', 'u5']},
    {id: 'closed', title: 'Ancienne', host_id: 'u1', closed_at: 5, members: ['u1', 'u2']},
  ];
  const state = {networksDown: false};
  const identify = req => users[(req.headers.get('cookie') || '').split('=')[1]?.[0]];
  const env = {
    CHAT_DB: db,
    WARLIKE_SERVER: {async fetch(req) { const u = identify(req); return Response.json({user: u ? {...u, role: 'member'} : null}); }},
    NETWORKS: {async fetch(req) {
      if (state.networksDown) return Response.json({}, {status: 503});
      const u = identify(req);
      return Response.json({meetings: meetings.filter(m => u && m.members.includes(u.id)).map(({members, ...m}) => m)});
    }},
  };
  const origin = 'https://chat.example';
  const post = async (path, body, who) => {
    const res = await onRequest({env, request: new Request(origin + '/api/' + path, {method: 'POST', headers: {origin, 'content-type': 'application/json', ...(who ? {cookie: cookie(who)} : {})}, body: JSON.stringify(body)})});
    return {status: res.status, data: await res.json()};
  };
  return {raw, state, post};
}

test('only signed-in hosts and invitees join an open meeting', async () => {
  const t = setup();
  try {
    assert.equal((await t.post('meeting-join', {id: 'weekly'})).status, 401);
    assert.equal((await t.post('meeting-join', {id: 'bad id!'}, 'A')).status, 400);
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'F')).status, 404, 'not invited');
    assert.equal((await t.post('meeting-join', {id: 'closed'}, 'A')).status, 404, 'closed meeting');
    assert.equal((await t.post('meeting-join', {id: 'unknown'}, 'A')).status, 404);
    assert.deepEqual((await t.post('meeting-join', {id: 'weekly'}, 'A')).data, {ok: true, title: 'Point hebdo', host: true, max: 4});
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'B')).data.host, false);
    t.state.networksDown = true;
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'C')).status, 503, 'fails closed when Networks cannot confirm access');
  } finally { t.raw.close(); }
});

test('participants see each other and exchange signals exactly once', async () => {
  const t = setup();
  try {
    assert.equal((await t.post('meeting-poll', {id: 'weekly'}, 'A')).status, 403, 'polling requires joining first');
    for (const who of ['A', 'B']) await t.post('meeting-join', {id: 'weekly'}, who);
    const first = (await t.post('meeting-poll', {id: 'weekly'}, 'A')).data;
    assert.deepEqual(first, {me: 'u1', peers: [{id: 'u2', username: 'Bob'}], signals: []});
    assert.equal((await t.post('meeting-signal', {id: 'weekly', to: 'u2', kind: 'offer', sdp: 'v=0 offer'}, 'A')).status, 201);
    assert.equal((await t.post('meeting-signal', {id: 'weekly', to: 'u1', kind: 'hello'}, 'B')).status, 201);
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'B')).data.signals, [{from: 'u1', kind: 'offer', sdp: 'v=0 offer'}]);
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'B')).data.signals, [], 'a delivered signal is not delivered again');
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'A')).data.signals, [{from: 'u2', kind: 'hello', sdp: ''}]);
    // Une nouvelle offre remplace celle qui attendait encore.
    await t.post('meeting-signal', {id: 'weekly', to: 'u2', kind: 'offer', sdp: 'old'}, 'A');
    await t.post('meeting-signal', {id: 'weekly', to: 'u2', kind: 'offer', sdp: 'new'}, 'A');
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'B')).data.signals.map(s => s.sdp), ['new']);
  } finally { t.raw.close(); }
});

test('signals are validated and never reach people outside the meeting', async () => {
  const t = setup();
  try {
    for (const who of ['A', 'B']) await t.post('meeting-join', {id: 'weekly'}, who);
    const signal = (body, who = 'A') => t.post('meeting-signal', {id: 'weekly', ...body}, who);
    assert.equal((await signal({to: 'u2', kind: 'offer'})).status, 400, 'an offer needs a description');
    assert.equal((await signal({to: 'u2', kind: 'offer', sdp: 'x'.repeat(48001)})).status, 400);
    assert.equal((await signal({to: 'u2', kind: 'candidate', sdp: 'x'})).status, 400);
    assert.equal((await signal({to: 'u1', kind: 'offer', sdp: 'x'})).status, 400, 'not to oneself');
    assert.equal((await signal({to: 'u3', kind: 'offer', sdp: 'x'})).status, 404, 'Carol has not joined');
    assert.equal((await signal({to: 'u1', kind: 'offer', sdp: 'x'}, 'C')).status, 403, 'Carol must join before signalling');
    assert.equal(t.raw.prepare('SELECT COUNT(*) AS n FROM chat_meeting_signals').get().n, 0);
  } finally { t.raw.close(); }
});

test('a meeting holds four participants; leaving frees a place', async () => {
  const t = setup();
  try {
    for (const who of ['A', 'B', 'C', 'D']) assert.equal((await t.post('meeting-join', {id: 'weekly'}, who)).status, 200);
    const full = await t.post('meeting-join', {id: 'weekly'}, 'E');
    assert.equal(full.status, 409);
    assert.match(full.data.error, /4 participants/);
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'A')).status, 200, 'someone already inside can rejoin');
    assert.equal((await t.post('meeting-poll', {id: 'weekly'}, 'A')).data.peers.length, 3);
    await t.post('meeting-signal', {id: 'weekly', to: 'u1', kind: 'offer', sdp: 'x'}, 'D');
    assert.equal((await t.post('meeting-leave', {id: 'weekly'}, 'D')).status, 200);
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'A')).data, {me: 'u1', peers: [{id: 'u2', username: 'Bob'}, {id: 'u3', username: 'Carol'}], signals: []}, 'their pending signals leave with them');
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'E')).status, 200);
  } finally { t.raw.close(); }
});

test('a participant who stops answering disappears and frees their place', async () => {
  const t = setup();
  try {
    for (const who of ['A', 'B', 'C', 'D']) await t.post('meeting-join', {id: 'weekly'}, who);
    t.raw.exec("UPDATE chat_meeting_peers SET seen_at=seen_at-20000 WHERE user_id='u4'");
    assert.deepEqual((await t.post('meeting-poll', {id: 'weekly'}, 'A')).data.peers.map(p => p.id), ['u2', 'u3']);
    assert.equal((await t.post('meeting-join', {id: 'weekly'}, 'E')).status, 200);
    t.raw.exec("UPDATE chat_meeting_peers SET seen_at=seen_at-40000 WHERE user_id='u2'");
    assert.equal((await t.post('meeting-poll', {id: 'weekly'}, 'B')).status, 403, 'after a long silence, joining again is required');
  } finally { t.raw.close(); }
});
