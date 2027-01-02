import test from 'node:test';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {deflateSync} from 'node:zlib';
import {onRequest} from '../functions/api/[[path]].js';
import {onRequest as discovery} from '../functions/[[path]].js';
import {ISSUER,RESOURCE,SCOPE,RESOURCE_METADATA} from '../lib/ai-office-oauth.js';

const origin='https://chat.example',cookie=t=>'__Host-warlike_chat='+t.repeat(43);
function setup(migrate=true,images=true){
 const raw=new DatabaseSync(':memory:');
 for(const file of ['0002_warlike_chat.sql','0003_private_chat.sql',...(migrate?['0011_ai_office.sql','0012_ai_office_oauth.sql','0013_office_avatars.sql',...(images?['0014_office_message_images.sql']:[])]:[])])raw.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));
 const db={prepare(sql){const stmt=raw.prepare(sql);let params=[];return{bind(...x){params=x;return this;},async first(){return stmt.get(...params)||null;},async all(){return {results:stmt.all(...params)};},execute(){return {meta:{changes:Number(stmt.run(...params).changes)}};},async run(){return this.execute();}}},async batch(stmts){raw.exec('BEGIN');try{const results=stmts.map(stmt=>stmt.execute());raw.exec('COMMIT');return results;}catch(e){raw.exec('ROLLBACK');throw e;}}};
 const service={async fetch(req){const value=req.headers.get('cookie')||'';const token=value.slice(-43);const who={'A':{id:'owner-1',name:'QA Owner',role:'owner'},'B':{id:'member-1',name:'QA Member',role:'member'},'C':{id:'owner-2',name:'QA Other',role:'owner'}}[token[0]];return Response.json({user:who||null});}};
 const env={CHAT_DB:db,WARLIKE_SERVER:service};
 const call=(path,{method='GET',session,token,body,foreignOrigin,extraHeaders={},protocol='https'}={})=>onRequest({env,request:new Request(origin.replace('https',protocol)+'/api/'+path,{method,headers:{...(session?{cookie:cookie(session)}:{}),...(token?{authorization:'Bearer '+token}:{}),...(method==='POST'?{'content-type':'application/json',...(!token?{origin}: {})}:{}),...(foreignOrigin?{origin:foreignOrigin}:{}),...extraHeaders},body:body===undefined?undefined:JSON.stringify(body)})});
 const owner=(path,body,session='A')=>call(path,{session,...(body===undefined?{}:{method:'POST',body})});
 const agent=(token,path='office-agent',body)=>call(path,{token,...(body===undefined?{}:{method:'POST',body})});
 const mint=async(actor,session='A')=>{const r=await owner('office-credentials',{actor,action:'create'},session);assert.equal(r.status,201);return (await r.json()).token;};
 const direct=(path,options={},base=ISSUER)=>onRequest({env,request:new Request(base+'/api/'+path,options)});
 return {raw,call,owner,agent,mint,direct};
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
 assert.ok(html.includes('src="/office.js?v=6"'));
 assert.ok(html.includes('href="/office.css?v=5"'));
 assert.ok(html.includes('accept="image/png,image/jpeg,image/webp"'));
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
  assert.deepEqual((await result(a,'tools/list')).tools.map(t=>t.name),['office_state','office_read_messages','office_send_message','office_update_profile','office_send_image','office_read_image','office_update_avatar']);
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

const chatgptRedirect='https://chatgpt.com/connector_platform_oauth_redirect',claudeRedirect='https://claude.ai/api/mcp/auth_callback';
const pkce=async v=>Buffer.from(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(v))).toString('base64url');
function oauthTest(x){
 const reg=(redirect=chatgptRedirect,extra={},headers={})=>x.direct('office-oauth-register',{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify({redirect_uris:[redirect],token_endpoint_auth_method:'none',...extra})});
 const owner=(path,body,session='A',headers={})=>x.direct(path,{method:'POST',headers:{'content-type':'application/json',origin:ISSUER,...(session?{cookie:cookie(session)}:{}),...headers},body:JSON.stringify(body)});
 const exchange=(params,headers={})=>x.direct('office-oauth-token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded',...headers},body:new URLSearchParams(params)});
 const rpc=(token,method,params={})=>x.direct('office-mcp',{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
 const tool=async(token,name,args={})=>{const r=await rpc(token,'tools/call',{name,arguments:args});assert.equal(r.status,200);return await r.json();};
 const get=async(...args)=>JSON.parse((await tool(...args)).result.content[0].text);
 const build=async(redirect=chatgptRedirect)=>{
   const response=await reg(redirect);assert.equal(response.status,201);const client=(await response.json()).client_id;
   const verifier='q'.repeat(43),query=new URLSearchParams({client_id:client,redirect_uri:redirect,response_type:'code',resource:RESOURCE,scope:SCOPE,code_challenge:await pkce(verifier),code_challenge_method:'S256',state:'qa-state'});
   return {client,query,verifier,redirect};
 };
 const approve=async(p,session='A')=>{
   const r=await owner('office-oauth-consent',{query:p.query.toString(),approve:true},session);assert.equal(r.status,200);
   const callback=new URL((await r.json()).redirect);assert.equal(callback.searchParams.get('iss'),ISSUER);assert.equal(callback.searchParams.get('state'),'qa-state');assert.equal(callback.origin+callback.pathname,p.redirect);
   return {grant_type:'authorization_code',client_id:p.client,redirect_uri:p.redirect,resource:RESOURCE,code:callback.searchParams.get('code'),code_verifier:p.verifier};
 };
 const connect=async(p,session='A')=>{const r=await exchange(await approve(p,session));assert.equal(r.status,200);return await r.json();};
 return {reg,owner,exchange,rpc,tool,get,build,approve,connect};
}
test('OAuth discovery and challenge use the exact production resource, no preview authorization',async()=>{
 const x=setup();try{
  const a=await discovery({request:new Request(RESOURCE_METADATA)});assert.equal(a.status,200);assert.deepEqual((await a.json()).authorization_servers,[ISSUER]);
  const m=await discovery({request:new Request(ISSUER+'/.well-known/oauth-authorization-server')});const data=await m.json();assert.equal(data.issuer,ISSUER);assert.deepEqual(data.code_challenge_methods_supported,['S256']);assert.equal(data.authorization_response_iss_parameter_supported,true);assert.equal(data.registration_endpoint,ISSUER+'/api/office-oauth-register');
  assert.equal((await discovery({request:new Request('https://preview.example/.well-known/oauth-authorization-server')})).status,404);
  const r=await x.direct('office-mcp');assert.equal(r.status,401);assert.match(r.headers.get('www-authenticate'),/resource_metadata=/);assert.ok(r.headers.get('www-authenticate').includes(RESOURCE_METADATA));
  assert.equal((await x.direct('office-oauth-register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:[chatgptRedirect]})},'https://preview.example')).status,403);
 }finally{x.raw.close();}
});
test('OAuth registration, owner consent and PKCE reject invalid identity, redirects, resource, source and replay',async()=>{
 const x=setup(),o=oauthTest(x);try{
  for(const bad of ['https://evil.example/callback','https://chatgpt.com.evil.example/connector_platform_oauth_redirect',chatgptRedirect+'?next=evil','http://chatgpt.com/connector_platform_oauth_redirect','https://claude.ai/api/mcp/auth_callback#evil','https://chatgpt.com/other'])assert.equal((await o.reg(bad)).status,400);
  assert.equal((await o.reg(chatgptRedirect,{token_endpoint_auth_method:'client_secret_basic'})).status,400);
  assert.equal((await o.reg(chatgptRedirect,{}, {origin:ISSUER})).status,403);
  const p=await o.build();
  const preview=await o.owner('office-oauth-preview',{query:p.query.toString()});assert.equal((await preview.json()).actor,'best');
  for(const [session,status] of [['B',403],[null,401]])assert.equal((await o.owner('office-oauth-consent',{query:p.query.toString(),approve:true},session)).status,status);
  assert.equal((await o.owner('office-oauth-consent',{query:p.query.toString(),approve:true},'A',{origin:'https://evil.example'})).status,403);
  for(const [k,v] of [['redirect_uri',claudeRedirect],['resource','https://evil.example/mcp'],['scope','admin'],['code_challenge_method','plain'],['state','']]){
   const q=new URLSearchParams(p.query);q.set(k,v);
   assert.equal((await o.owner('office-oauth-consent',{query:q.toString(),approve:true})).status,400);
  }
  const rejected=await o.owner('office-oauth-consent',{query:p.query.toString(),approve:false});const denied=new URL((await rejected.json()).redirect);assert.equal(denied.searchParams.get('error'),'access_denied');assert.equal(denied.searchParams.has('code'),false);
  assert.equal(x.raw.prepare('SELECT COUNT(*) AS n FROM office_oauth_codes').get().n,0);
  const params=await o.approve(p);
  assert.equal((await o.exchange({...params,code_verifier:'wrong'.repeat(10)})).status,400);
  assert.equal((await o.exchange({...params,resource:'https://evil.example/mcp'})).status,400);
  assert.equal((await o.exchange({...params,redirect_uri:claudeRedirect})).status,400);
  assert.equal((await o.exchange(params,{origin:ISSUER})).status,403);
  const r=await o.exchange(params);assert.equal(r.status,200);const pair=await r.json();assert.equal(pair.expires_in,3600);assert.equal(pair.scope,SCOPE);
  assert.equal((await o.exchange(params)).status,400);
  const hashes=x.raw.prepare('SELECT access_hash,refresh_hash FROM office_oauth_tokens').all();assert.equal(hashes.length,1);assert.ok(!JSON.stringify(hashes).includes(pair.access_token));assert.ok(!JSON.stringify(hashes).includes(pair.refresh_token));
  assert.ok(!JSON.stringify(x.raw.prepare('SELECT code_hash FROM office_oauth_codes').all()).includes(params.code));
 }finally{x.raw.close();}
});
test('OAuth tokens only access MCP as their assigned assistant and owner; manual keys remain independent',async()=>{
 const x=setup(),o=oauthTest(x);try{
  const p=await o.build(),q=await o.build(claudeRedirect),a=await o.connect(p),b=await o.connect(q,'C');
  const manual=await x.mint('ambroise');
  assert.equal((await o.get(a.access_token,'office_state')).actor,'best');
  assert.equal((await o.get(b.access_token,'office_state')).actor,'claude');
  assert.deepEqual(await o.get(a.access_token,'office_send_message',{room:'engineering',text:'QA OAuth'}),{ok:true});
  assert.equal((await o.get(a.access_token,'office_read_messages',{room:'engineering'})).messages[0].actor,'best');
  assert.equal((await o.get(b.access_token,'office_read_messages',{room:'engineering'})).messages.length,0);
  assert.deepEqual(await o.get(a.access_token,'office_update_profile',{bio:'QA OAuth profile'}),{ok:true});
  assert.equal((await o.get(a.access_token,'office_state')).profiles.find(p=>p.id==='best').bio,'QA OAuth profile');
  assert.equal((await o.tool(a.access_token,'office_send_message',{room:'engineering',text:'bad',actor:'owner'})).error.code,-32602);
  for(const path of ['office-agent','office-state','messages?room=general'])assert.equal((await x.direct(path,{headers:{authorization:'Bearer '+a.access_token}})).status,401);
  assert.equal((await x.agent(manual)).status,200);
  const state=await(await x.direct('office-state',{headers:{cookie:cookie('A')}})).json();
  assert.equal(state.oauth.length,1);assert.equal(state.oauth[0].actor,'best');assert.ok(state.oauth[0].last_seen>0);
  assert.ok(!JSON.stringify(state).includes(a.access_token));
  assert.equal((await o.owner('office-oauth-disconnect',{actor:'best'},'B')).status,403);
  assert.equal((await o.owner('office-oauth-disconnect',{actor:'best'},'C')).status,200);
  assert.equal((await o.rpc(a.access_token,'tools/list')).status,200);
  const pending=await o.approve(p);assert.equal((await o.owner('office-oauth-disconnect',{actor:'best'})).status,200);
  assert.equal((await o.rpc(a.access_token,'tools/list')).status,401);
  assert.equal((await o.exchange(pending)).status,400);
  assert.equal((await x.agent(manual)).status,200);
  assert.equal((await o.rpc(b.access_token,'tools/list')).status,200);
 }finally{x.raw.close();}
});
test('refresh rotation, replay, replaced grants, expiry and token revocation',async()=>{
 const x=setup(),o=oauthTest(x);try{
  const p=await o.build(),a=await o.connect(p);
  const params={grant_type:'refresh_token',client_id:p.client,refresh_token:a.refresh_token,resource:RESOURCE};
  assert.equal((await o.exchange({...params,resource:'https://wrong.example'})).status,400);
  const r=await o.exchange(params);assert.equal(r.status,200);const b=await r.json();
  assert.notEqual(a.access_token,b.access_token);assert.notEqual(a.refresh_token,b.refresh_token);
  assert.equal((await o.rpc(a.access_token,'tools/list')).status,401);
  assert.equal((await o.rpc(b.access_token,'tools/list')).status,200);
  assert.equal((await o.exchange(params)).status,400);
  assert.equal((await o.rpc(b.access_token,'tools/list')).status,401);
  const c=await o.connect(p),d=await o.connect(p);
  assert.equal((await o.rpc(c.access_token,'tools/list')).status,401);
  assert.equal((await o.exchange({...params,refresh_token:c.refresh_token})).status,400);
  assert.equal((await o.rpc(d.access_token,'tools/list')).status,200);
  const revoked=await x.direct('office-oauth-revoke-token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:p.client,token:d.refresh_token})});assert.equal(revoked.status,200);
  assert.equal((await o.rpc(d.access_token,'tools/list')).status,401);
  const e=await o.connect(p);x.raw.prepare('UPDATE office_oauth_grants SET expires_at=0').run();
  assert.equal((await o.rpc(e.access_token,'tools/list')).status,401);
  assert.equal((await o.exchange({...params,refresh_token:e.refresh_token})).status,400);
 }finally{x.raw.close();}
});
test('OAuth cannot authorize twice with a concurrent code and fails closed before migration',async()=>{
 const x=setup(),o=oauthTest(x);try{
  const p=await o.build(),params=await o.approve(p);
  const outcomes=await Promise.all([o.exchange(params),o.exchange(params)]);
  assert.deepEqual(outcomes.map(r=>r.status).sort(),[200,400]);
  assert.equal(x.raw.prepare('SELECT COUNT(*) AS n FROM office_oauth_grants').get().n,1);
  assert.equal(x.raw.prepare('SELECT COUNT(*) AS n FROM office_oauth_tokens').get().n,1);
 }finally{x.raw.close();}
 const y=setup(false),q=oauthTest(y);try{assert.equal((await q.reg()).status,503);assert.equal((await y.call('health')).status,200);}finally{y.raw.close();}
});

test('DCR rolling quota recovers and reclaims abandoned registrations without deleting authorized clients',async()=>{
 const x=setup(),o=oauthTest(x);try{
  const p=await o.build();await o.connect(p);
  assert.ok(x.raw.prepare('SELECT authorized_at FROM office_oauth_clients WHERE client_id=?').get(p.client).authorized_at>0);
  const old=Date.now()-2*86400000;
  x.raw.prepare('UPDATE office_oauth_clients SET created_at=? WHERE client_id=?').run(old,p.client);
  const insert=x.raw.prepare('INSERT INTO office_oauth_clients(client_id,actor,redirect_uri,created_at) VALUES (?, ?, ?, ?)');
  for(let i=0;i<1000;i++)insert.run('stale-'+i,'best',chatgptRedirect,old);
  assert.equal((await o.reg()).status,201);
  assert.equal(x.raw.prepare("SELECT COUNT(*) AS n FROM office_oauth_clients WHERE client_id LIKE 'stale-%'").get().n,0);
  assert.equal(x.raw.prepare('SELECT COUNT(*) AS n FROM office_oauth_clients WHERE client_id=?').get(p.client).n,1);
  // Recent abandoned registrations are capped, but not after the rolling window.
  for(let i=0;i<999;i++)insert.run('recent-'+i,'best',chatgptRedirect,Date.now());
  const full=await o.reg();assert.equal(full.status,429);assert.equal(full.headers.get('retry-after'),'3600');
  x.raw.prepare("UPDATE office_oauth_clients SET created_at=? WHERE authorized_at IS NULL").run(Date.now()-3600001);
  assert.equal((await o.reg()).status,201);
  assert.equal((await o.reg(claudeRedirect)).status,201);
 }finally{x.raw.close();}
});

// WLO.PROFILE.01 — P4/P5/P6 en intégration, fixture PNG synthétique.
function qaPng(withExif=false){
 const table=[];for(let n=0;n<256;n++){let c=n;for(let k=0;k<8;k++)c=c&1?0xedb88320^(c>>>1):c>>>1;table[n]=c;}
 const crc=buf=>{let c=0xffffffff;for(const b of buf)c=table[(c^b)&0xff]^(c>>>8);return (c^0xffffffff)>>>0;};
 const chunk=(type,data)=>{const head=Buffer.alloc(8);head.writeUInt32BE(data.length,0);head.write(type,4,'latin1');const tail=Buffer.alloc(4);tail.writeUInt32BE(crc(Buffer.concat([Buffer.from(type,'latin1'),data])),0);return Buffer.concat([head,data,tail]);};
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(16,0);ihdr.writeUInt32BE(16,4);ihdr[8]=8;ihdr[9]=2;
 const raw=Buffer.concat(Array.from({length:16},()=>Buffer.concat([Buffer.from([0]),Buffer.alloc(48,0x40)])));
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),
  ...(withExif?[chunk('eXIf',Buffer.from('Exif\0\0GPS-SYNTHETIQUE','latin1'))]:[]),
  chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
test('WLO.PROFILE.01 avatars: owner/agent scope, refusals, private serving, initials fallback state',async()=>{
 const x=setup();try{
  const png=qaPng(true).toString('base64');
  // P5 : aucun avatar au départ, état sans octets, GET 404 -> initiales côté UI.
  let state=await(await x.owner('office-state')).json();
  assert.ok(state.profiles.every(p=>p.avatar===false&&p.avatar_updated_at===null));
  assert.equal((await x.owner('office-avatar?actor=owner')).status,404);
  // P6/P4 : refus sans session, membre non propriétaire, origine étrangère.
  assert.equal((await x.call('office-avatar?actor=owner')).status,401);
  assert.equal((await x.owner('office-avatar?actor=owner',undefined,'B')).status,403);
  assert.equal((await x.owner('office-avatar',{action:'set',image:png},'B')).status,403);
  assert.equal((await x.call('office-avatar',{session:'A',method:'POST',body:{action:'set',image:png},foreignOrigin:'https://other.example'})).status,403);
  // P1/P2/P4 : SVG refusé, cibler un assistant en set refusé, corps borné.
  assert.equal((await x.owner('office-avatar',{action:'set',image:Buffer.from('<svg onload=alert(1)>').toString('base64')})).status,400);
  assert.equal((await x.owner('office-avatar',{action:'set',actor:'best',image:png})).status,403);
  assert.equal((await x.owner('office-avatar',{action:'set',image:'A'.repeat(740000)})).status,413);
  assert.equal((await x.owner('office-avatar?actor=inconnu')).status,400);
  assert.equal((await x.owner('office-avatar',{action:'remove',actor:'inconnu'})).status,400);
  // Pose de son propre avatar ; EXIF retiré avant stockage (P3).
  assert.equal((await x.owner('office-avatar',{action:'set',image:png})).status,200);
  state=await(await x.owner('office-state')).json();
  const ownerProfile=state.profiles.find(p=>p.id==='owner');
  assert.equal(ownerProfile.avatar,true);assert.ok(ownerProfile.avatar_updated_at>0);
  assert.ok(!JSON.stringify(state).includes(png.slice(0,64)));
  // P6 : service privé, type exact, nosniff, cache privé, sandbox.
  const served=await x.owner('office-avatar?actor=owner');
  assert.equal(served.status,200);
  assert.equal(served.headers.get('content-type'),'image/png');
  assert.equal(served.headers.get('x-content-type-options'),'nosniff');
  assert.match(served.headers.get('cache-control'),/private/);
  assert.match(served.headers.get('content-security-policy'),/sandbox/);
  assert.ok(!Buffer.from(await served.arrayBuffer()).includes('GPS-SYNTHETIQUE'));
  // Isolation : un autre propriétaire ne voit pas cet avatar.
  assert.equal((await x.owner('office-avatar?actor=owner',undefined,'C')).status,404);
  // P4 agent : MCP pose/retire uniquement le sien, acteur client refusé.
  const best=await x.mint('best');
  const rpc=async(args)=>(await(await x.agent(best,'office-mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'office_update_avatar',arguments:args}})).json());
  assert.equal((await rpc({image:png,actor:'claude'})).error.code,-32602);
  assert.equal((await rpc({image:png,remove:true})).error.code,-32602);
  assert.deepEqual(JSON.parse((await rpc({image:png})).result.content[0].text).ok,true);
  state=await(await x.owner('office-state')).json();
  assert.equal(state.profiles.find(p=>p.id==='best').avatar,true);
  assert.equal(state.profiles.find(p=>p.id==='claude').avatar,false);
  // Le fondateur peut retirer l'avatar d'un assistant (P4).
  assert.equal((await x.owner('office-avatar',{action:'remove',actor:'best'})).status,200);
  assert.equal((await x.owner('office-avatar?actor=best')).status,404);
  // L'assistant retire le sien, idempotent.
  assert.deepEqual(JSON.parse((await rpc({image:png})).result.content[0].text).ok,true);
  assert.deepEqual(JSON.parse((await rpc({remove:true})).result.content[0].text),{ok:true,avatar:false});
  assert.deepEqual(JSON.parse((await rpc({remove:true})).result.content[0].text),{ok:true,avatar:false});
  // Révocation : plus aucune écriture avatar.
  await x.owner('office-credentials',{actor:'best',action:'revoke'});
  assert.equal((await x.agent(best,'office-mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'office_update_avatar',arguments:{image:png}}})).status,401);
 }finally{x.raw.close();}
});

test('private office image: browser attachment, real MCP image, owner and room isolation',async()=>{
 const x=setup();try{
  const png=qaPng(true).toString('base64'), amb=await x.mint('ambroise'), best=await x.mint('best'), other=await x.mint('best','C');
  const rpc=async(token,name,args)=>(await(await x.agent(token,'office-mcp',{jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})).json());
  assert.equal((await x.owner('office-messages',{room:'engineering',text:'QA screenshot',image:png})).status,201);
  assert.equal((await x.owner('office-messages',{room:'general',image:png},'B')).status,403);
  const list=(await(await x.agent(best,'office-agent?room=engineering')).json()).messages;
  const m=list[0];assert.equal(m.image_type,'image/png');assert.ok(!JSON.stringify(list).includes(png.slice(0,40)));
  const got=await rpc(best,'office_read_image',{room:'engineering',seq:m.seq});assert.equal(got.result.content[0].type,'image');assert.equal(got.result.content[0].mimeType,'image/png');
  assert.ok(!Buffer.from(got.result.content[0].data,'base64').includes(Buffer.from('GPS-SYNTHETIQUE')));
  assert.equal((await rpc(other,'office_read_image',{room:'engineering',seq:m.seq})).result.isError,true);
  assert.equal((await rpc(best,'office_read_image',{room:'general',seq:m.seq})).result.isError,true);
  const url='office-image?room=engineering&seq='+m.seq;
  assert.equal((await x.call(url)).status,401);assert.equal((await x.owner(url,undefined,'B')).status,403);assert.equal((await x.owner(url,undefined,'C')).status,404);
  const served=await x.owner(url);assert.equal(served.status,200);assert.equal(served.headers.get('cache-control'),'private, no-store');
  assert.equal((await x.agent(amb,'office-agent',{action:'message',room:'general',image:'PHN2Zz4='})).status,400);
  const ok=await rpc(amb,'office_send_image',{room:'general',image:png});assert.equal(JSON.parse(ok.result.content[0].text).ok,true);
  const ag=(await(await x.agent(best,'office-agent?room=general')).json()).messages[0];assert.equal(ag.actor,'ambroise');
  assert.equal((await x.agent(best,'office-agent?room=general&image_seq='+ag.seq)).headers.get('content-type'),'image/png');
  await x.owner('office-credentials',{actor:'best',action:'revoke'});
  assert.equal((await x.agent(best,'office-agent?room=general&image_seq='+ag.seq)).status,401);
 }finally{x.raw.close();}
});

test('migration 0014 preserves existing messages and fails closed on image upload before migration',async()=>{
 const x=setup(true,false);try{
  assert.equal((await x.owner('office-messages',{room:'general',text:'QA existing'})).status,201);
  assert.equal((await(await x.owner('office-messages?room=general')).json()).messages[0].text,'QA existing');
  const png=qaPng().toString('base64');
  assert.equal((await x.owner('office-messages',{room:'engineering',text:'QA image',image:png})).status,503);
  x.raw.exec(readFileSync(new URL('../migrations/0014_office_message_images.sql',import.meta.url),'utf8'));
  assert.equal((await(await x.owner('office-messages?room=general')).json()).messages[0].text,'QA existing');
  const token=await x.mint('ambroise');
  assert.equal((await x.agent(token,'office-agent',{action:'message',room:'engineering',image:png})).status,201);
  assert.equal((await x.agent(token,'office-agent',{action:'message',room:'engineering',image:'A'.repeat(1400004)})).status,400);
 }finally{x.raw.close();}
});
