import {test} from 'node:test';import assert from 'node:assert/strict';import {DatabaseSync} from 'node:sqlite';import {readFileSync} from 'node:fs';import {onRequest} from '../functions/api/[[path]].js';
function setup(){const raw=new DatabaseSync(':memory:');raw.exec(readFileSync(new URL('../migrations/0002_warlike_chat.sql',import.meta.url),'utf8'));raw.exec(readFileSync(new URL('../migrations/0003_private_chat.sql',import.meta.url),'utf8'));for(const file of ['0004_calls.sql','0005_availability.sql','0006_removed_index.sql','0007_reactions.sql','0010_edits.sql'])raw.exec(readFileSync(new URL('../migrations/'+file,import.meta.url),'utf8'));const db={prepare(sql){let s=raw.prepare(sql),args=[];return {bind(...a){args=a;return this},async first(){return s.get(...args)||null},async all(){return {results:s.all(...args)}},async run(){const r=s.run(...args);return {meta:{changes:Number(r.changes)}}}}}};const token='A'.repeat(43);let role='member',mustChange=false;const service={async fetch(req){const path=new URL(req.url).pathname;if(path.endsWith('/login'))return Response.json({mustChange},{headers:{'set-cookie':`__Host-warlike_session=${token}; Path=/; HttpOnly; Secure`}});if(path.endsWith('/session')){const k=req.headers.get('cookie');const id=k==='__Host-warlike_session='+token?'u1':k==='__Host-warlike_session='+'B'.repeat(43)?'u2':k==='__Host-warlike_session='+'C'.repeat(43)?'u3':null;return Response.json({user:id?{id,name:{u1:'Alice',u2:'Bob',u3:'Carol'}[id],role}:null,mustChange});}return Response.json({ok:true});}};let policy=true;const checks=[];const env={CHAT_DB:db,WARLIKE_SERVER:service,NETWORKS:{async fetch(req){checks.push({cookie:req.headers.get('cookie'),peer:(await req.json()).peer});return policy===null?Response.json({}, {status:503}):Response.json({allowed:policy});}}};const origin='https://chat.example';const call=(p,o={})=>onRequest({request:new Request(origin+'/api/'+p,o),env});const post=(body,cookie)=>({method:'POST',headers:{origin,'content-type':'application/json',...(cookie?{cookie}: {})},body:JSON.stringify(body)});return {raw,call,post,token,checks,policy:x=>policy=x,role:x=>role=x,change:x=>mustChange=x};}
test('connexion commune, restrictions, messages et modération propriétaire',async()=>{const t=setup();try{assert.equal((await t.call('messages')).status,401);assert.equal((await t.call('register',t.post({}))).status,403);const temp=await (t.change(true),t.call('login',t.post({username:'a',password:'b'})));assert.equal(temp.status,403);t.change(false);const login=await t.call('login',t.post({username:'a',password:'b'}));assert.equal(login.status,200);const cookie=login.headers.get('set-cookie').split(';')[0];assert.match(login.headers.get('set-cookie'),/HttpOnly; Secure; SameSite=Strict/);const send=await t.call('messages',t.post({room:'general',text:'Bonjour'},cookie));assert.equal(send.status,201);assert.equal((await t.call('messages',t.post({room:'general',text:'trop vite'},cookie))).status,429);const msg=await(await t.call('messages?room=general',{headers:{cookie}})).json();assert.equal(msg.messages[0].text,'Bonjour');assert.equal((await t.call('moderate',t.post({id:msg.messages[0].id},cookie))).status,403);t.role('owner');assert.equal((await t.call('moderate',t.post({id:msg.messages[0].id},cookie))).status,200);assert.equal((await(await t.call('messages?room=general',{headers:{cookie}})).json()).messages.length,0);assert.equal((await t.call('logout',t.post({},cookie))).status,200)}finally{t.raw.close()}});
test('origine étrangère et corps excessif refusés',async()=>{const t=setup();try{let o=t.post({username:'a',password:'b'});o.headers.origin='https://evil.example';assert.equal((await t.call('login',o)).status,403);assert.equal((await t.call('login',t.post({username:'a'.repeat(9000),password:'b'}))).status,413)}finally{t.raw.close()}});

test('private room rejects outsiders',async()=>{const t=setup();try{const cookie='__Host-warlike_chat='+t.token;t.raw.exec("INSERT INTO chat_presence VALUES ('u2','Bob',0),('u3','Carol',0)");const d=await t.call('direct',t.post({member:'u2'},cookie));assert.equal(d.status,200);const {room}=await d.json();assert.equal((await t.call('messages',t.post({room,text:'private'},cookie))).status,201);t.raw.exec("INSERT INTO chat_direct VALUES ('dm-other','u2','u3');INSERT INTO chat_rooms VALUES ('dm-other','Privé','')");assert.equal((await t.call('messages?room=dm-other',{headers:{cookie}})).status,404);assert.equal((await t.call('messages',t.post({room:'dm-other',text:'no'},cookie))).status,404);const rooms=await(await t.call('rooms',{headers:{cookie}})).json();assert.ok(!rooms.rooms.some(r=>r.id==='dm-other'));}finally{t.raw.close()}});
test('message identity is stable and owner cannot moderate direct messages',async()=>{const t=setup();try{const cookie='__Host-warlike_chat='+t.token;t.raw.exec("INSERT INTO chat_presence VALUES ('u2','Alice',0)");const {room}=await(await t.call('direct',t.post({member:'u2'},cookie))).json();assert.equal((await t.call('messages',t.post({room,text:'confidentiel'},cookie))).status,201);const {messages}=await(await t.call('messages?room='+room,{headers:{cookie}})).json();assert.equal(messages[0].user_id,'u1');t.role('owner');assert.equal((await t.call('moderate',t.post({id:messages[0].id},cookie))).status,404);}finally{t.raw.close()}});

test('search is scoped to authorized room and literal text',async()=>{const t=setup();try{const cookie='__Host-warlike_chat='+t.token;await t.call('messages',t.post({room:'general',text:'Bonjour studio'},cookie));const result=await(await t.call('search?room=general&q=studio',{headers:{cookie}})).json();assert.equal(result.messages.length,1);t.raw.exec("INSERT INTO chat_direct VALUES ('dm-other','u2','u3');INSERT INTO chat_rooms VALUES ('dm-other','Privé','')");assert.equal((await t.call('search?room=dm-other&q=studio',{headers:{cookie}})).status,404);assert.equal((await t.call('search?room=general&q=studio')).status,401);}finally{t.raw.close()}});

test('three independent identities exchange messages and reject outsiders',async()=>{const t=setup();try{const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43),c='__Host-warlike_chat='+'C'.repeat(43);for(const cookie of [a,b,c])assert.equal((await t.call('members',{headers:{cookie}})).status,200);const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();assert.ok(room);assert.equal((await(await t.call('direct',t.post({member:'u1'},b))).json()).room,room);for(const [cookie,text] of [[a,'secret alpha'],[b,'secret beta']])assert.equal((await t.call('messages',t.post({room,text},cookie))).status,201);for(const cookie of [a,b]){const {messages}=await(await t.call('messages?room='+room,{headers:{cookie}})).json();assert.equal(messages.length,2);assert.deepEqual(new Set(messages.map(m=>m.user_id)),new Set(['u1','u2']));}for(const path of ['messages?room='+room,'search?room='+room+'&q=secret'])assert.equal((await t.call(path,{headers:{cookie:c}})).status,404);assert.equal((await t.call('messages',t.post({room,text:'intrusion'},c))).status,404);assert.ok(!(await(await t.call('rooms',{headers:{cookie:c}})).json()).rooms.some(r=>r.id===room));}finally{t.raw.close();}});

test('private sends enforce policy in both directions and fail closed',async()=>{const t=setup();try{const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43);await t.call('members',{headers:{cookie:a}});await t.call('members',{headers:{cookie:b}});const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();assert.equal((await t.call('messages',t.post({room,text:'history'},a))).status,201);t.policy(false);for(const cookie of [a,b])assert.equal((await t.call('messages',t.post({room,text:'blocked'},cookie))).status,403);assert.deepEqual(t.checks.slice(-2),[{cookie:'__Host-warlike_networks='+t.token,peer:'u2'},{cookie:'__Host-warlike_networks='+'B'.repeat(43),peer:'u1'}]);t.policy(null);assert.equal((await t.call('messages',t.post({room,text:'unavailable'},b))).status,503);assert.equal((await(await t.call('messages?room='+room,{headers:{cookie:b}})).json()).messages.length,1);t.policy(true);assert.equal((await t.call('messages',t.post({room,text:'resumed'},b))).status,201);}finally{t.raw.close();}});

test('opening a room returns the latest messages and older pages on demand',async()=>{
 const t=setup();
 try{
  const cookie='__Host-warlike_chat='+t.token,insert=t.raw.prepare("INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) VALUES (?,?,'u2','Bob',?,?)");
  for(let i=1;i<=130;i++)insert.run('m'+String(i).padStart(3,'0'),'general','message '+i,i);
  const get=async q=>(await t.call('messages?room=general'+q,{headers:{cookie}})).json();
  const latest=await get('');
  assert.equal(latest.messages.length,100);assert.equal(latest.more,true);
  assert.equal(latest.messages[0].text,'message 31');assert.equal(latest.messages.at(-1).text,'message 130');
  const oldest=latest.messages[0],older=await get('&before='+oldest.created_at+'&beforeId='+oldest.id);
  assert.deepEqual(older.messages.map(m=>m.text),Array.from({length:30},(_,i)=>'message '+(i+1)));assert.equal(older.more,false);
  const last=latest.messages.at(-1);assert.equal((await get('&after='+last.created_at+'&afterId='+last.id)).messages.length,0);
  insert.run('m131','general','message 131',131);
  assert.deepEqual((await get('&after='+last.created_at+'&afterId='+last.id)).messages.map(m=>m.text),['message 131']);
  assert.equal((await t.call('messages?room=general&before=-1',{headers:{cookie}})).status,400);
  assert.equal((await t.call('messages?room=general&since=abc',{headers:{cookie}})).status,400);
 }finally{t.raw.close();}
});

test('moderated messages are reported to connected clients',async()=>{
 const t=setup();
 try{
  const cookie='__Host-warlike_chat='+t.token;
  t.raw.exec("INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) VALUES ('keep','general','u2','Bob','reste',1),('gone','general','u2','Bob','retiré',2)");
  const first=await(await t.call('messages?room=general',{headers:{cookie}})).json();
  assert.equal(first.messages.length,2);assert.ok(Number.isSafeInteger(first.now));assert.deepEqual(first.removed,[]);
  t.role('owner');assert.equal((await t.call('moderate',t.post({id:'gone'},cookie))).status,200);t.role('member');
  const next=await(await t.call('messages?room=general&after=2&afterId=gone&since='+(first.now-1),{headers:{cookie}})).json();
  assert.deepEqual(next.removed,['gone']);assert.deepEqual(next.messages,[]);
  assert.deepEqual((await(await t.call('messages?room=general&after=2&afterId=gone&since='+(next.now+1000),{headers:{cookie}})).json()).removed,[]);
  t.raw.exec("INSERT INTO chat_direct VALUES ('dm-other','u2','u3');INSERT INTO chat_rooms VALUES ('dm-other','Privé','')");
  assert.equal((await t.call('messages?room=dm-other&since=1',{headers:{cookie}})).status,404);
 }finally{t.raw.close();}
});

test('rooms expose the direct peer and the latest activity from other members',async()=>{
 const t=setup();
 try{
  const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43);
  for(const cookie of [a,b])await t.call('members',{headers:{cookie}});
  const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();
  const rooms=async cookie=>(await(await t.call('rooms',{headers:{cookie}})).json()).rooms;
  let mine=await rooms(a);
  assert.equal(mine.find(r=>r.id===room).peer,'u2');assert.equal(mine.find(r=>r.id===room).last_at,null);
  assert.equal(mine.find(r=>r.id==='general').peer,null);
  assert.equal((await t.call('messages',t.post({room,text:'de moi'},a))).status,201);
  assert.equal((await rooms(a)).find(r=>r.id===room).last_at,null,'own messages are never unread');
  const theirs=(await rooms(b)).find(r=>r.id===room);
  assert.equal(theirs.peer,'u1');assert.ok(theirs.last_at>0);
  t.raw.exec("UPDATE chat_messages SET deleted_at=1");
  assert.equal((await rooms(b)).find(r=>r.id===room).last_at,null,'removed messages are not activity');
 }finally{t.raw.close();}
});

test('members retract their own messages only, including private ones',async()=>{
 const t=setup();
 try{
  const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43);
  for(const cookie of [a,b])await t.call('members',{headers:{cookie}});
  const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();
  assert.equal((await t.call('messages',t.post({room,text:'oups'},a))).status,201);
  const first=await(await t.call('messages?room='+room,{headers:{cookie:b}})).json(),id=first.messages[0].id;
  assert.equal((await t.call('retract',t.post({id},b))).status,404,'someone else cannot retract it');
  assert.equal((await t.call('retract',t.post({id:'bad id'},a))).status,400);
  assert.equal((await t.call('retract',t.post({id},a))).status,200);
  assert.equal((await t.call('retract',t.post({id},a))).status,404,'already removed');
  const next=await(await t.call('messages?room='+room+'&after='+first.messages[0].created_at+'&afterId='+id+'&since='+(first.now-1),{headers:{cookie:b}})).json();
  assert.deepEqual(next.removed,[id]);
  assert.equal((await(await t.call('messages?room='+room,{headers:{cookie:b}})).json()).messages.length,0);
 }finally{t.raw.close();}
});

test('reactions toggle, stay inside readable rooms and follow the private policy',async()=>{
 const t=setup();
 try{
  const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43),c='__Host-warlike_chat='+'C'.repeat(43);
  for(const cookie of [a,b,c])await t.call('members',{headers:{cookie}});
  t.raw.exec("INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) VALUES ('pub','general','u1','Alice','bravo',10)");
  const list=async(cookie,room='general')=>(await(await t.call('reactions?room='+room,{headers:{cookie}})).json()).reactions;
  assert.deepEqual(await(await t.call('react',t.post({id:'pub',emoji:'👍'},b))).json(),{ok:true,active:true});
  assert.equal((await t.call('react',t.post({id:'pub',emoji:'👍'},c))).status,200);
  assert.equal((await t.call('react',t.post({id:'pub',emoji:'🎉'},b))).status,200);
  assert.deepEqual(await list(a),[{message_id:'pub',emoji:'👍',count:2,mine:false},{message_id:'pub',emoji:'🎉',count:1,mine:false}]);
  assert.equal((await list(b))[0].mine,true);
  assert.deepEqual(await(await t.call('react',t.post({id:'pub',emoji:'👍'},b))).json(),{ok:true,active:false});
  assert.equal((await list(a))[0].count,1);
  assert.equal((await t.call('react',t.post({id:'pub',emoji:'<script>'},b))).status,400);
  assert.equal((await t.call('react',t.post({id:'missing',emoji:'👍'},b))).status,404);
  assert.equal((await t.call('reactions?room=general')).status,401);
  const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();
  t.raw.prepare("INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) VALUES ('priv',?,'u1','Alice','secret',20)").run(room);
  assert.equal((await t.call('react',t.post({id:'priv',emoji:'❤️'},c))).status,404,'outsiders cannot react to private messages');
  assert.equal((await t.call('reactions?room='+room,{headers:{cookie:c}})).status,404);
  t.policy(false);assert.equal((await t.call('react',t.post({id:'priv',emoji:'❤️'},b))).status,403);
  t.policy(true);assert.equal((await t.call('react',t.post({id:'priv',emoji:'❤️'},b))).status,200);
  assert.deepEqual(await list(a,room),[{message_id:'priv',emoji:'❤️',count:1,mine:false}]);
  t.raw.exec("UPDATE chat_messages SET deleted_at=1 WHERE id='priv'");
  assert.deepEqual(await list(a,room),[]);
  assert.equal((await t.call('react',t.post({id:'priv',emoji:'❤️'},b))).status,404);
 }finally{t.raw.close();}
});

test('only the owner creates channels, with safe unique identifiers',async()=>{
 const t=setup();
 try{
  const cookie='__Host-warlike_chat='+t.token;
  assert.equal((await t.call('room-create',t.post({name:'Projet Démo'},cookie))).status,403);
  t.role('owner');
  const created=await t.call('room-create',t.post({name:'  Projet   Démo ',description:'Préparation de la démo'},cookie));
  assert.equal(created.status,201);assert.deepEqual(await created.json(),{room:'projet-demo'});
  assert.equal((await t.call('room-create',t.post({name:'projet demo'},cookie))).status,409);
  for(const name of ['x','DM secret','dm','!!!','a'.repeat(29),42])assert.equal((await t.call('room-create',t.post({name},cookie))).status,400,String(name));
  t.role('member');
  const {rooms}=await(await t.call('rooms',{headers:{cookie:'__Host-warlike_chat='+'B'.repeat(43)}})).json();
  assert.deepEqual(rooms.find(r=>r.id==='projet-demo'),{id:'projet-demo',name:'Projet Démo',description:'Préparation de la démo',peer:null,last_at:null});
  assert.equal((await t.call('messages',t.post({room:'projet-demo',text:'Bienvenue'},cookie))).status,201);
 }finally{t.raw.close();}
});

test('members edit their own messages; others get the new text and an edited mark',async()=>{
 const t=setup();
 try{
  const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43);
  for(const cookie of [a,b])await t.call('members',{headers:{cookie}});
  assert.equal((await t.call('messages',t.post({room:'general',text:'Rendez-vous lundy'},a))).status,201);
  const first=await(await t.call('messages?room=general',{headers:{cookie:b}})).json(),message=first.messages[0];
  assert.equal(message.edited_at,undefined);assert.deepEqual(first.edited,[]);
  assert.equal((await t.call('edit',t.post({id:message.id,text:'pirate'},b))).status,404,'someone else cannot edit it');
  for(const text of ['','   ','x'.repeat(2001),42])assert.equal((await t.call('edit',t.post({id:message.id,text},a))).status,400);
  const done=await t.call('edit',t.post({id:message.id,text:'  Rendez-vous lundi  '},a));
  assert.equal(done.status,200);const {edited_at}=await done.json();assert.ok(edited_at>=message.created_at);
  const next=await(await t.call('messages?room=general&after='+message.created_at+'&afterId='+message.id+'&since='+(first.now-1),{headers:{cookie:b}})).json();
  assert.deepEqual(next.edited,[{id:message.id,text:'Rendez-vous lundi',edited_at}]);
  const reopened=await(await t.call('messages?room=general',{headers:{cookie:b}})).json();
  assert.equal(reopened.messages[0].text,'Rendez-vous lundi');assert.equal(reopened.messages[0].edited_at,edited_at);
  assert.equal((await(await t.call('search?room=general&q=lundi',{headers:{cookie:b}})).json()).messages.length,1,'search uses the corrected text');
  assert.equal((await t.call('retract',t.post({id:message.id},a))).status,200);
  assert.equal((await t.call('edit',t.post({id:message.id,text:'trop tard'},a))).status,404,'a removed message cannot be edited');
  assert.deepEqual((await(await t.call('messages?room=general&after=1&afterId=x&since=1',{headers:{cookie:b}})).json()).edited,[]);
 }finally{t.raw.close();}
});

test('private edits follow the policy, and messages work without the edits table',async()=>{
 const t=setup();
 try{
  const a='__Host-warlike_chat='+t.token,b='__Host-warlike_chat='+'B'.repeat(43);
  for(const cookie of [a,b])await t.call('members',{headers:{cookie}});
  const {room}=await(await t.call('direct',t.post({member:'u2'},a))).json();
  assert.equal((await t.call('messages',t.post({room,text:'secret'},a))).status,201);
  const id=(await(await t.call('messages?room='+room,{headers:{cookie:a}})).json()).messages[0].id;
  t.policy(false);assert.equal((await t.call('edit',t.post({id,text:'bloqué'},a))).status,403);
  t.policy(true);assert.equal((await t.call('edit',t.post({id,text:'secret corrigé'},a))).status,200);
  t.raw.exec('DROP TABLE chat_edits');
  const plain=await(await t.call('messages?room='+room+'&since=1',{headers:{cookie:b}})).json();
  assert.equal(plain.messages[0].text,'secret corrigé');assert.equal(plain.messages[0].edited_at,undefined);assert.deepEqual(plain.edited,[]);
  assert.equal((await t.call('edit',t.post({id,text:'sans table'},a))).status,503);
  assert.equal((await(await t.call('messages?room='+room,{headers:{cookie:b}})).json()).messages[0].text,'secret corrigé','the text is not changed when the edit cannot be recorded');
 }finally{t.raw.close();}
});
