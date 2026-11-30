import assert from 'node:assert/strict';
import {chromium} from 'playwright';
import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import {onRequest} from '../functions/api/[[path]].js';
const raw=new DatabaseSync(':memory:');
for(const name of ['0002_warlike_chat','0003_private_chat','0004_calls','0005_availability','0006_removed_index','0007_reactions','0010_edits'])raw.exec(readFileSync(new URL('../migrations/'+name+'.sql',import.meta.url),'utf8'));
const db={prepare(sql){const s=raw.prepare(sql);let args=[];return {bind(...a){args=a;return this},async first(){return s.get(...args)||null},async all(){return {results:s.all(...args)}},async run(){return {meta:{changes:Number(s.run(...args).changes)}}}}}};
const identities=['Alice','Bob','Carol'].map((name,i)=>({id:'u'+i,name,role:i?'member':'owner',token:String.fromCharCode(65+i).repeat(43)}));
const active=new Set();let blocked=false;
const env={CHAT_DB:db,WARLIKE_SERVER:{async fetch(req){const path=new URL(req.url).pathname;const token=req.headers.get('cookie')?.split('=')[1];if(path.endsWith('/login')){const body=await req.json();const u=identities.find(x=>x.name===body.login);if(!u||body.password!=='qa-password')return Response.json({}, {status:401});active.add(u.token);return Response.json({mustChange:false},{headers:{'set-cookie':'__Host-warlike_session='+u.token+'; Path=/; Secure; HttpOnly'}});}if(path.endsWith('/logout')){active.delete(token);return Response.json({ok:true});}const u=identities.find(x=>x.token===token&&active.has(token));return Response.json({user:u?{id:u.id,name:u.name,role:u.role}:null});}},NETWORKS:{async fetch(req){if(new URL(req.url).pathname.endsWith('/chat-policy'))return Response.json({allowed:!blocked});return Response.json({contacts:[],meetings:[]});}}};
const browser=await chromium.launch({headless:true,channel:process.env.PW_CHANNEL||undefined});
try{
 const pages=[];
 for(const u of identities){
  const ctx=await browser.newContext();let sessionCookie='';
  await ctx.route('**/api/**',async route=>{const q=route.request(),url=new URL(q.url());const headers=new Headers(q.headers());headers.set('origin','https://chat.test');if(sessionCookie)headers.set('cookie',sessionCookie);const res=await onRequest({env,request:new Request('https://chat.test'+url.pathname+url.search,{method:q.method(),headers,body:q.postData()??undefined})});const cookie=res.headers.get('set-cookie');if(cookie)sessionCookie=cookie.split(';')[0];await route.fulfill({status:res.status,contentType:'application/json',body:await res.text()});});
  const page=await ctx.newPage();pages.push(page);await page.goto('http://127.0.0.1:8765/');await page.locator('#loginSubmit:enabled').waitFor();await page.locator('[name=username]').fill(u.name);await page.locator('[name=password]').fill('qa-password');await page.locator('#loginSubmit').click();await page.locator('#chat').waitFor({state:'visible'});
 }
 const [a,b,c]=pages;
 await a.locator('#members button').filter({hasText:'Bob'}).click({timeout:25000});
 await a.waitForFunction(()=>document.querySelector('#room').value.startsWith('dm-'));
 const room=await a.locator('#room').inputValue();
 await a.locator('#message').fill('QA secret Alice');await a.locator('#sendForm button').click();await a.locator('#feed').getByText('QA secret Alice',{exact:true}).waitFor();
 await b.locator('#members button').filter({hasText:'Alice'}).click();await b.locator('#feed').getByText('QA secret Alice',{exact:true}).waitFor();
 await b.locator('#message').fill('QA secret Bob');await b.locator('#sendForm button').click();await a.locator('#feed').getByText('QA secret Bob',{exact:true}).waitFor();
 assert.equal(await c.evaluate(async room=>(await fetch('/api/messages?room='+room)).status,room),404);
 // Création d'un canal par la propriétaire ; les autres membres le voient apparaître, sans pouvoir en créer.
 assert.equal(await b.locator('#channelPanel').isVisible(),false);
 await a.locator('#channelPanel summary').click();await a.locator('#channelCreate [name=name]').fill('Projet Démo');await a.locator('#channelCreate button').click();
 await a.locator('#roomList button[aria-current=true]').filter({hasText:'# Projet Démo'}).waitFor();
 assert.equal(await a.locator('#room').inputValue(),'projet-demo');
 await b.locator('#roomList button').filter({hasText:'# Projet Démo'}).waitFor({timeout:25000});
 await a.locator('#directList button').filter({hasText:'Bob'}).click();await a.locator('#feed').getByText('QA secret Bob',{exact:true}).waitFor();
 // Mention, réaction et suppression de son propre message, vues par le correspondant.
 await a.locator('#message').fill('@Bob tu valides ?');await a.locator('#message').press('Enter');
 await b.locator('#feed article.mentions-me .mention').getByText('@Bob',{exact:true}).waitFor();
 assert.equal(await a.locator('#feed article.mentions-me').count(),0,'the author is not notified of their own mention');
 const mention=b.locator('#feed article').filter({hasText:'@Bob tu valides ?'});
 await mention.getByRole('button',{name:'Réagir',exact:true}).click();await mention.getByRole('button',{name:'Réagir avec ✅'}).click();
 await mention.locator('.reactions button[aria-pressed=true]').getByText('✅ 1').waitFor();
 await a.locator('#feed article').filter({hasText:'@Bob tu valides ?'}).locator('.reactions button[aria-pressed=false]').getByText('✅ 1').waitFor({timeout:30000});
 assert.equal(await mention.getByRole('button',{name:'Supprimer'}).count(),0,'only the author can delete');
 a.on('dialog',dialog=>dialog.accept());
 await a.locator('#feed article').filter({hasText:'@Bob tu valides ?'}).getByRole('button',{name:'Supprimer'}).click();
 await a.locator('#feed').getByText('@Bob tu valides ?').waitFor({state:'detached'});
 await b.locator('#feed').getByText('@Bob tu valides ?').waitFor({state:'detached',timeout:30000});
 // Modification de son propre message : le correspondant reçoit le nouveau texte et la mention « modifié ».
 await a.locator('#message').fill('QA brouillon');await a.locator('#message').press('Enter');
 await b.locator('#feed').getByText('QA brouillon',{exact:true}).waitFor();
 assert.equal(await b.locator('#feed article').filter({hasText:'QA brouillon'}).getByRole('button',{name:'Modifier'}).count(),0,'only the author can edit');
 await a.locator('#feed article').filter({hasText:'QA brouillon'}).getByRole('button',{name:'Modifier'}).click();
 await a.locator('#feed .editor textarea').fill('QA version finale');await a.locator('#feed .editor textarea').press('Enter');
 await a.locator('#feed article').filter({hasText:'QA version finale'}).locator('b').getByText(/· modifié$/).waitFor();
 assert.equal(await a.locator('#feed .editor').count(),0);
 await b.locator('#feed article').filter({hasText:'QA version finale'}).locator('b').getByText(/· modifié$/).waitFor({timeout:30000});
 assert.equal(await b.locator('#feed').getByText('QA brouillon',{exact:true}).count(),0);
 // Annuler une modification ne change rien.
 await a.locator('#feed article').filter({hasText:'QA version finale'}).getByRole('button',{name:'Modifier'}).click();
 await a.locator('#feed .editor textarea').fill('abandon');await a.locator('#feed .editor textarea').press('Escape');
 await a.locator('#feed').getByText('QA version finale',{exact:true}).waitFor();
 // Appel depuis la conversation privée : les liens visent le bon collaborateur.
 assert.match(await a.locator('#audioCall').getAttribute('href'),/^\/calls\.html\?peer=u1&kind=audio$/);
 assert.match(await a.locator('#videoCall').getAttribute('href'),/kind=video$/);
 // Non-lus : Alice est sur un canal, Bob lui écrit en privé.
 await a.locator('#roomList button').filter({hasText:'général'}).click();
 assert.equal(await a.locator('#audioCall').isVisible(),false);
 await b.locator('#message').fill('QA non lu');await b.locator('#message').press('Enter');await b.locator('#feed').getByText('QA non lu',{exact:true}).waitFor();
 await a.locator('#directList button.unread').filter({hasText:'Bob'}).waitFor({timeout:25000});
 assert.match(await a.title(),/^\(1\) WarLike Chat$/);
 await a.locator('#directList button').filter({hasText:'Bob'}).click();await a.locator('#feed').getByText('QA non lu',{exact:true}).waitFor();
 await a.locator('#directList button.unread').waitFor({state:'detached'});assert.equal(await a.title(),'WarLike Chat');
 // Historique : ouverture sur les messages récents, anciens à la demande, sans perdre sa place de lecture.
 const insert=raw.prepare("INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) VALUES (?,'gaming','u2','Carol',?,?)");
 for(let i=1;i<=130;i++)insert.run('old'+String(i).padStart(3,'0'),'Ancien message '+i,i);
 await a.locator('#roomList button').filter({hasText:'gaming'}).click();
 await a.locator('#feed').getByText('Ancien message 130',{exact:true}).waitFor();
 assert.equal(await a.locator('#feed article').count(),100);
 assert.ok(await a.evaluate(()=>{const f=document.querySelector('#feed');return f.scrollHeight-f.scrollTop-f.clientHeight<5;}),'opens at the latest message');
 await a.locator('#loadOlder').click();await a.locator('#feed').getByText('Ancien message 1',{exact:true}).waitFor();
 assert.equal(await a.locator('#feed article').count(),130);assert.equal(await a.locator('#loadOlder').isVisible(),false);
 assert.equal(await a.locator('#feed article p').first().innerText(),'Ancien message 1');
 assert.equal(await a.locator('#feed .day').count(),1,'one separator for a single day of history');
 assert.match(await a.locator('#feed .day').innerText(),/1970/);
 assert.equal(await a.evaluate(()=>document.querySelector('#feed').firstElementChild.className),'day');
 await a.evaluate(()=>{document.querySelector('#feed').scrollTop=0;});
 await c.locator('#roomList button').filter({hasText:'gaming'}).click();
 await c.locator('#message').fill('QA ligne 1');await c.locator('#message').press('Shift+Enter');await c.locator('#message').pressSequentially('QA ligne 2');await c.locator('#sendForm button').click();
 await a.locator('#feed article').nth(130).waitFor({state:'attached'});
 assert.equal(await a.locator('#feed article p').last().innerText(),'QA ligne 1\nQA ligne 2');
 assert.equal(await a.evaluate(()=>document.querySelector('#feed').scrollTop),0,'reading position is kept when new messages arrive');
 assert.deepEqual((await a.locator('#feed .day').allInnerTexts()).map(t=>t.toLowerCase()).slice(-1),['aujourd’hui']);
 assert.equal(await a.locator('#feed .day').count(),2);
 // Filtre des membres.
 await a.locator('#memberFilter').fill('car');
 assert.deepEqual(await a.locator('#members button:visible .label').allInnerTexts(),['Carol']);
 await a.locator('#memberFilter').fill('');
 assert.equal(await a.locator('#members button:visible').count(),2);
 // Modération : un message retiré disparaît chez les membres connectés sans rechargement.
 await c.locator('#feed article').nth(100).waitFor({state:'attached'});
 raw.prepare("UPDATE chat_messages SET deleted_at=?,deleted_by='owner' WHERE id='old130'").run(Date.now()+1000);
 for(const page of [a,c])await page.locator('#feed').getByText('Ancien message 130',{exact:true}).waitFor({state:'detached',timeout:30000});
 blocked=true;assert.equal(await b.evaluate(async room=>(await fetch('/api/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({room,text:'blocked'})})).status,room),403);
 await b.locator('#accountMenu summary').click();await b.locator('#logout').click();await b.locator('#auth').waitFor({state:'visible'});assert.equal(await b.locator('#feed article').count(),0);
 assert.equal(await b.evaluate(async room=>(await fetch('/api/messages?room='+room)).status,room),401);
 console.log('PASS: three browser contexts, real Chat handler and SQLite, mocked Server and Networks');
}finally{await browser.close();raw.close();}
