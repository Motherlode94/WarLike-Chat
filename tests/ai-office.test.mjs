import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';

const origin='https://chat.example',cookie=t=>'__Host-warlike_chat='+t.repeat(43);
function setup(migrate=true){
 const raw=new DatabaseSync(':memory:');
 for(const file of ['0002_warlike_chat.sql','0003_private_chat.sql',...(migrate?['0011_ai_office.sql']:[])])raw.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 const db={prepare(sql){const stmt=raw.prepare(sql);let params=[];return{bind(...x){params=x;return this;},async first(){return stmt.get(...params)||null;},async all(){return {results:stmt.all(...params)};},async run(){return {meta:{changes:Number(stmt.run(...params).changes)}};}}}};
 const service={async fetch(req){const value=req.headers.get('cookie')||'';const token=value.slice(-43);const who={'A':{id:'owner-1',name:'QA Owner',role:'owner'},'B':{id:'member-1',name:'QA Member',role:'member'},'C':{id:'owner-2',name:'QA Other',role:'owner'}}[token[0]];return Response.json({user:who||null});}};
 const env={CHAT_DB:db,WARLIKE_SERVER:service};
 const call=(path,{method='GET',session,token,body,foreignOrigin,extraHeaders={},protocol='https'}={})=>onRequest({env,request:new Request(origin.replace('https',protocol)+'/api/'+path,{method,headers:{...(session?{cookie:cookie(session)}:{}),...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'?{'content-type':'application/json',...(!token?{origin}: {})}:{}),...(foreignOrigin?{origin:foreignOrigin}:{}),...extraHeaders},body:body===undefined?undefined:JSON.stringify(body)})});
 const owner=(path,body,session='A')=>call(path,{session,...(body===undefined?{}:{method:'POST',body})});
 const agent=(token,path='office-agent',body)=>call(path,{token,...(body===undefined?{}:{method:'POST',body})});
 const mint=async(actor,session='A')=>{const r=await owner('office-credentials',{actor,action:'create'},session);assert.equal(r.status,201);return (await r.json()).token;};
 return {raw,call,owner,agent,mint};
}
test('owner-only office, public chat remains separate, missing migration fails closed',async()=>{
 const x=setup();try{
  assert.equal((await x.call('office-state')).status,401);
  assert.equal((await x.owner('office-state',undefined,'B')).status,403);
  for(const [path,body] of [['office-messages',{room:'general',text:'not allowed'}],['office-profile',{bio:'no'}],['office-credentials',{actor:'best',action:'create'}]])assert.equal((await x.owner(path,body,'B')).status,403);
  assert.equal((await x.call('office-messages',{session:'A',method:'POST',body:{room:'general',text:'no'},foreignOrigin:'https://other.example'})).status,403);
  const state=await(await x.owner('office-state')).json();assert.equal(state.rooms.length,4);assert.equal(state.profiles.length,4);assert.deepEqual(state.keys,[]);
  assert.equal((await x.owner('office-messages',{room:'general',text:'private QA'})).status,201);
  assert.equal((await x.owner('office-messages?room=general',undefined,'B')).status,403);
  assert.equal((await(await x.owner('office-messages?room=general',undefined,'C')).json()).messages.length,0);
  assert.equal((await(await x.owner('messages?room=general',undefined,'B')).json()).messages.length,0);
  assert.equal((await x.owner('office-messages',{room:'general',text:'too soon'})).status,429);
 }finally{x.raw.close();}
 const y=setup(false);try{assert.equal((await y.owner('office-state')).status,503);assert.equal((await y.call('health')).status,200);}finally{y.raw.close();}
});
test('independent scoped credentials, verified author, relay labels, profile and owner isolation',async()=>{
 const x=setup();try{
  const a=await x.mint('best'),b=await x.mint('ambroise'),c=await x.mint('claude'),other=await x.mint('best','C');
  assert.match(a,/^wl-office-[a-f0-9]{64}$/);assert.equal(new Set([a,b,c,other]).size,4);
  const rows=x.raw.prepare('SELECT digest FROM office_keys').all();assert.ok(rows.every(r=>r.digest.length===64&&![a,b,c,other].includes(r.digest)));
  const state=await(await x.owner('office-state')).json();assert.equal(state.keys.length,3);assert.ok(!JSON.stringify(state).includes(a));assert.ok(state.keys.every(k=>!('digest' in k)));
  const agentState=await(await x.agent(a)).json();assert.equal(agentState.actor,'best');assert.ok(!('keys' in agentState));
  assert.equal((await x.agent(a,'office-agent',{action:'profile',bio:'QA architecture',actor:'claude'})).status,200);
  assert.equal((await(await x.agent(b)).json()).profiles.find(p=>p.id==='best').bio,'QA architecture');
  assert.equal((await x.owner('office-profile',{bio:'QA owner profile',actor:'best'})).status,200);
  assert.equal((await(await x.agent(c)).json()).profiles.find(p=>p.id==='owner').bio,'QA owner profile');
  assert.equal((await x.agent(a,'office-agent',{action:'message',room:'engineering',text:'QA design',actor:'owner',owner_id:'owner-2'})).status,201);
  assert.equal((await x.agent(b,'office-agent',{action:'message',room:'engineering',text:'QA implementation'})).status,201);
  assert.equal((await x.agent(c,'office-agent',{action:'message',room:'engineering',text:'QA review'})).status,201);
  assert.equal((await x.owner('office-messages',{room:'engineering',text:'QA external relay',relay_for:'claude'})).status,201);
  assert.equal((await x.agent(a,'office-agent',{action:'message',room:'engineering',text:'impersonation',relay_for:'claude'})).status,403);
  const {messages}=await(await x.agent(b,'office-agent?room=engineering')).json();
  assert.deepEqual(messages.map(m=>m.actor),['best','ambroise','claude','owner']);
  assert.equal(messages.at(-1).relay_for,'claude');
  assert.equal((await(await x.agent(other,'office-agent?room=engineering')).json()).messages.length,0);
  assert.equal((await x.agent(a,'office-state')).status,401);
  assert.equal((await x.agent(a,'messages?room=general')).status,401);
  assert.equal((await x.agent(a,'office-agent',{action:'create',actor:'claude'})).status,400);
  assert.equal((await x.agent(a,'office-agent?room=unknown')).status,400);
  assert.equal((await x.agent(a,'office-agent',{action:'message',room:'engineering',text:'x'.repeat(4001)})).status,400);
  assert.equal((await x.agent(a,'office-agent',{action:'message',room:'engineering',text:'retry'})).status,429);
  assert.ok((await(await x.owner('office-state')).json()).keys.find(k=>k.actor==='best').last_seen>0);
 }finally{x.raw.close();}
});
test('agent rejects cookies, browser origins and invalid/expired/revoked keys; rotation invalidates old token',async()=>{
 const x=setup();try{
  const a=await x.mint('best');assert.equal((await x.agent('invalid')).status,401);
  assert.equal((await x.call('office-agent',{token:a,session:'A'})).status,403);
  assert.equal((await x.call('office-agent',{token:a,foreignOrigin:origin})).status,403);
  assert.equal((await x.call('office-agent',{token:a,protocol:'http'})).status,403);
  assert.equal((await x.call('office-agent',{token:a,extraHeaders:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await x.call('office-credentials',{token:a,method:'POST',body:{actor:'claude',action:'create'}})).status,403);
  const b=await x.mint('best');assert.notEqual(a,b);assert.equal((await x.agent(a)).status,401);assert.equal((await x.agent(b)).status,200);
  assert.equal((await x.owner('office-credentials',{actor:'best',action:'revoke'})).status,200);
  assert.equal((await x.agent(b)).status,401);
  const c=await x.mint('best');x.raw.prepare('UPDATE office_keys SET expires_at=0 WHERE actor=?').run('best');
  assert.equal((await x.agent(c)).status,401);
 }finally{x.raw.close();}
});
test('cursor pagination returns complete chronological slices and stays scoped to room and owner',async()=>{
 const x=setup();try{
  const insert=x.raw.prepare('INSERT INTO office_messages(owner_id,room,actor,text,created_at) VALUES (?,?,?,?,?)');
  for(let i=1;i<=130;i++)insert.run('owner-1','general','best','QA '+i,i);
  insert.run('owner-2','general','best','other',131);insert.run('owner-1','engineering','best','other room',132);
  const get=async q=>(await x.owner('office-messages?room=general'+q)).json();
  const recent=await get('');assert.equal(recent.messages.length,100);assert.equal(recent.messages[0].text,'QA 31');assert.equal(recent.more,true);
  const older=await get('&before='+recent.messages[0].seq);assert.equal(older.messages.length,30);assert.equal(older.messages[0].text,'QA 1');
  const batch=await get('&after=0');assert.equal(batch.messages.length,100);assert.equal(batch.more,true);
  const next=await get('&after='+batch.messages.at(-1).seq);assert.equal(next.messages.length,30);assert.equal(next.more,false);
  assert.equal((await x.owner('office-messages?room=general&after=abc')).status,400);
  assert.equal((await x.owner('office-messages?room=general&after=1&before=2')).status,400);
 }finally{x.raw.close();}
});

test('office DOM contract and first-party assets',()=>{
 const html=readFileSync(new URL('../office.html',import.meta.url),'utf8');
 const js=readFileSync(new URL('../office.js',import.meta.url),'utf8');
 const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(x=>x[1]);
 assert.equal(new Set(ids).size,ids.length);
 for(const [,id] of js.matchAll(/\$\('([^']+)'\)/g))assert.ok(ids.includes(id),'missing control '+id);
 assert.ok(html.includes('src="/office.js?v=2"'));
 assert.ok(html.includes('href="/office.css?v=2"'));
 assert.ok(readFileSync(new URL('../index.html',import.meta.url),'utf8').includes('href="/office.html"'));
});

test('MCP initialization, tools, authenticated writes and strict owner isolation',async()=>{
 const x=setup();try{
  const a=await x.mint('best'),b=await x.mint('claude','C');
  const rpc=(token,method,params={},id=1)=>x.agent(token,'office-mcp',{jsonrpc:'2.0',method,params,id});
  const result=async(...args)=>(await(await rpc(...args)).json()).result;
  const call=async(token,name,args={})=>result(token,'tools/call',{name,arguments:args});
  const value=async(...args)=>JSON.parse((await call(...args)).content[0].text);
  const init=await result(a,'initialize',{protocolVersion:'2025-11-25',capabilities:{},clientInfo:{name:'QA',version:'1'}});
  assert.equal(init.protocolVersion,'2025-11-25');assert.ok(init.capabilities.tools);
  assert.equal((await x.agent(a,'office-mcp',{jsonrpc:'2.0',method:'notifications/initialized'})).status,202);
  assert.deepEqual((await result(a,'tools/list')).tools.map(t=>t.name),['office_state','office_read_messages','office_send_message','office_update_profile']);
  const state=await value(a,'office_state');assert.equal(state.actor,'best');assert.ok(!('keys' in state));
  assert.deepEqual(await value(a,'office_send_message',{room:'engineering',text:'QA MCP'}),{ok:true});
  assert.deepEqual(await value(a,'office_update_profile',{bio:'QA MCP profile'}),{ok:true});
  assert.equal((await value(a,'office_read_messages',{room:'engineering',after:0})).messages[0].actor,'best');
  assert.equal((await value(b,'office_read_messages',{room:'engineering'})).messages.length,0);
  assert.equal((await value(b,'office_state')).profiles.find(p=>p.id==='best').bio,'Architecture, audits, conception et documentation.');
  assert.equal((await call(a,'office_send_message',{room:'engineering',text:'again'})).isError,true);
  assert.equal((await(await rpc(a,'tools/call',{name:'office_send_message',arguments:{room:'engineering',text:'bad',actor:'owner'}})).json()).error.code,-32602);
  assert.equal((await(await rpc(a,'tools/call',{name:'office_read_messages',arguments:{room:'engineering',after:1,before:2}})).json()).error.code,-32602);
  assert.equal((await(await rpc(a,'tools/call',{name:'office_send_message',arguments:{room:'engineering',text:'bad',relay_for:'claude'}})).json()).error.code,-32602);
  assert.equal((await(await rpc(a,'tools/call',{name:'office_keys'})).json()).error.code,-32602);
  assert.equal((await(await rpc(a,'unknown')).json()).error.code,-32601);
  assert.equal((await x.agent(a,'office-mcp')).status,405);
  // Notifications cannot initiate writes.
  assert.equal((await x.agent(a,'office-mcp',{jsonrpc:'2.0',method:'tools/call',params:{name:'office_update_profile',arguments:{bio:'not allowed'}}})).status,202);
  assert.equal((await value(a,'office_state')).profiles.find(p=>p.id==='best').bio,'QA MCP profile');
 }finally{x.raw.close();}
});
test('MCP refuses every unauthorized or browser-origin request, honors revocation and expiry',async()=>{
 const x=setup();try{
  const a=await x.mint('best'),body={jsonrpc:'2.0',id:1,method:'tools/list'};
  assert.equal((await x.agent('invalid','office-mcp',body)).status,401);
  assert.equal((await x.call('office-mcp',{method:'POST',token:a,body,session:'A'})).status,403);
  assert.equal((await x.call('office-mcp',{method:'POST',token:a,body,foreignOrigin:origin})).status,403);
  assert.equal((await x.call('office-mcp',{method:'POST',token:a,body,protocol:'http'})).status,403);
  assert.equal((await x.call('office-mcp',{method:'POST',token:a,body,extraHeaders:{'sec-fetch-site':'cross-site'}})).status,403);
  assert.equal((await x.call('office-mcp',{method:'POST',token:a,body,extraHeaders:{'mcp-protocol-version':'unsupported'}})).status,400);
  assert.equal((await x.agent(a,'office-mcp',{...body,jsonrpc:'1.0'})).status,400);
  await x.owner('office-credentials',{actor:'best',action:'revoke'});
  assert.equal((await x.agent(a,'office-mcp',body)).status,401);
  const b=await x.mint('best');x.raw.prepare('UPDATE office_keys SET expires_at=0 WHERE actor=?').run('best');
  assert.equal((await x.agent(b,'office-mcp',body)).status,401);
 }finally{x.raw.close();}
});
