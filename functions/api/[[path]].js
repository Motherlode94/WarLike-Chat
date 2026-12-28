import {oauthMachine,oauthOwner} from '../../lib/ai-office-oauth.js';
import {OWNER_PATHS,ownerOffice,agentOffice,officeMcp} from '../../lib/ai-office.js';
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{'cache-control':'no-store','x-content-type-options':'nosniff',...headers}});
const MEETING_MAX=4;
const REACTIONS=['👍','❤️','😂','🎉','👀','✅'];
const COOKIE='__Host-warlike_chat',TOKEN=/^[A-Za-z0-9_-]{43}$/,SERVER='https://warlike-server.pages.dev';
const readCookie=req=>{const parts=(req.headers.get('cookie')||'').split(';').map(x=>x.trim()).filter(x=>x.startsWith(COOKIE+'='));if(parts.length!==1)return null;const token=parts[0].slice(COOKIE.length+1);return TOKEN.test(token)?token:null};
const setCookie=(token,age)=>`${COOKIE}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`;
async function readBody(req,limit=8192){if(req.headers.get('content-type')?.split(';')[0]!=='application/json')throw new Error('format');if(Number(req.headers.get('content-length')||0)>limit)throw new Error('size');const reader=req.body?.getReader();if(!reader)throw new Error('format');const chunks=[];let size=0;for(;;){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw new Error('size')}chunks.push(value)}const bytes=new Uint8Array(size);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length}return JSON.parse(new TextDecoder().decode(bytes));}
async function server(req,env,path,{method='GET',token,body}={}){if(!env.WARLIKE_SERVER)throw new Error('server');const headers={origin:SERVER};const ip=req.headers.get('cf-connecting-ip');if(ip)headers['cf-connecting-ip']=ip;if(token)headers.cookie='__Host-warlike_session='+token;if(body)headers['content-type']='application/json';return env.WARLIKE_SERVER.fetch(new Request(SERVER+path,{method,headers,body,redirect:'manual'}));}
async function current(req,env){const token=readCookie(req);if(!token)return null;const r=await server(req,env,'/api/warlike-auth/session',{token});if(r.status===401||r.status===403)return null;if(!r.ok)throw new Error('server');const x=await r.json();return x.user&&!x.mustChange?{id:x.user.id,username:x.user.name,role:x.user.role}:null;}
export async function onRequest({request,env,waitUntil}){
 const db=env.CHAT_DB;if(!db||!env.WARLIKE_SERVER)return json({error:'Service Chat en cours de configuration.'},503);
 const url=new URL(request.url),path=url.pathname.replace(/^\/api\/?/,'').replace(/\/$/,''),method=request.method;
 if(!['GET','POST'].includes(method))return json({error:'Méthode refusée.'},405);
 if(['office-oauth-register','office-oauth-token','office-oauth-revoke-token'].includes(path)){try{return await oauthMachine({db,path,request,url,json,readBody});}catch(e){if(e instanceof SyntaxError||e.message==='format')return json({error:'invalid_request'},400);if(e.message==='size')return json({error:'invalid_request'},413);return json({error:'temporarily_unavailable'},503);}}
 if(path==='office-agent'||path==='office-mcp'){try{return await (path==='office-mcp'?officeMcp:agentOffice)({db,request,url,json,readBody});}catch(e){if(e instanceof SyntaxError)return json({error:'JSON invalide.'},400);if(e.message==='size')return json({error:'Requête trop volumineuse.'},413);if(e.message==='format')return json({error:'Requête invalide.'},400);return json({error:'AI Office temporairement indisponible.'},503);}}
 if(method==='POST'&&(url.protocol!=='https:'||request.headers.get('origin')!==url.origin||request.headers.get('sec-fetch-site')==='cross-site'))return json({error:'Origine refusée.'},403);
 try{
  if(path==='health'&&method==='GET'){await db.prepare('SELECT id FROM chat_rooms LIMIT 1').first();return json({ok:true,mode:'warlike-server'});}
  if(path==='register'&&method==='POST')return json({error:'Utilise ton compte WarLike fourni par ton administrateur.'},403);
  if(path==='login'&&method==='POST'){
   const b=await readBody(request);if(typeof b.username!=='string'||b.username.length>254||typeof b.password!=='string'||b.password.length>256)return json({error:'Identifiants invalides.'},400);
   const res=await server(request,env,'/api/warlike-auth/login',{method:'POST',body:JSON.stringify({login:b.username,password:b.password})});
   if(!res.ok)return json({error:res.status===429?'Trop de tentatives. Réessaie plus tard.':'Connexion impossible. Vérifie tes identifiants.'},res.status===429?429:res.status>=500?503:401);
   const data=await res.json(),match=/^__Host-warlike_session=([A-Za-z0-9_-]{43});/.exec(res.headers.get('set-cookie')||'');if(!match)return json({error:'Session serveur invalide.'},502);
   if(data.mustChange){await server(request,env,'/api/warlike-auth/logout',{method:'POST',token:match[1]}).catch(()=>{});return json({error:'Modifie d’abord tes identifiants temporaires sur WarLike Server.'},403)}
   return json({ok:true},200,{'set-cookie':setCookie(match[1],28800)});
  }
  if(path==='logout'&&method==='POST'){const token=readCookie(request);if(token){try{if(env.NETWORKS){const origin='https://warlike-networks.pages.dev';await env.NETWORKS.fetch(new Request(origin+'/api/push-revoke-session',{method:'POST',headers:{origin,cookie:'__Host-warlike_networks='+token,'content-type':'application/json'},body:JSON.stringify({app:'chat'}),redirect:'manual'}));}}catch{}finally{await server(request,env,'/api/warlike-auth/logout',{method:'POST',token}).catch(()=>{});}}return json({ok:true},200,{'set-cookie':setCookie('',0)});}
  const user=await current(request,env);
  if(path==='me'&&method==='GET')return json({user});
  if(!user)return json({error:'Connexion WarLike nécessaire.'},401);
  if(['office-oauth-preview','office-oauth-consent','office-oauth-disconnect'].includes(path))return await oauthOwner({db,user,path,request,url,json,readBody});
  if(OWNER_PATHS.has(path))return await ownerOffice({db,user,path,request,url,json,readBody});
  if(path==='push-revoke-session'&&method==='POST'){if(!env.NETWORKS)return json({error:'Networks non configuré.'},503);const origin='https://warlike-networks.pages.dev';const r=await env.NETWORKS.fetch(new Request(origin+'/api/push-revoke-session',{method:'POST',headers:{origin,cookie:'__Host-warlike_networks='+readCookie(request),'content-type':'application/json'},body:JSON.stringify({app:'chat'}),redirect:'manual'}));return json(await r.json(),r.status);}
  if((['meetings','contacts','push-config','push-subscriptions'].includes(path)&&method==='GET')||(['meeting-create','meeting-invite','meeting-close','contact-save','contact-delete','contact-flags','push-subscribe','push-unsubscribe','ice'].includes(path)&&method==='POST')){if(!env.NETWORKS)return json({error:'Networks non configuré.'},503);const origin='https://warlike-networks.pages.dev';const body=method==='POST'?JSON.stringify(await readBody(request)):undefined;const r=await env.NETWORKS.fetch(new Request(origin+'/api/'+path,{method,headers:{origin,cookie:'__Host-warlike_networks='+readCookie(request),'content-type':'application/json'},body,redirect:'manual'}));return json(await r.json(),r.status);}
  async function chatAllowed(peer){
   if(!env.NETWORKS)throw Error('policy unavailable');
   const origin='https://warlike-networks.pages.dev';
   const response=await env.NETWORKS.fetch(new Request(origin+'/api/chat-policy',{method:'POST',headers:{origin,cookie:'__Host-warlike_networks='+readCookie(request),'content-type':'application/json'},body:JSON.stringify({peer}),redirect:'manual'}));
   if(!response.ok)throw Error('policy unavailable');
   const policy=await response.json();if(typeof policy.allowed!=='boolean')throw Error('invalid policy');
   return policy.allowed;
  }
  const canRead=async room=>!!await db.prepare('SELECT r.id FROM chat_rooms r LEFT JOIN chat_direct d ON d.room_id=r.id WHERE r.id=? AND ((d.room_id IS NULL AND r.id NOT LIKE \'dm-%\') OR d.member_a=? OR d.member_b=?)').bind(room,user.id,user.id).first();
  if(path==='availability'&&method==='POST'){
   const b=await readBody(request);if(!['available','busy','away','dnd','meeting'].includes(b.status))return json({error:'Statut invalide.'},400);
   await db.prepare('INSERT INTO chat_availability(user_id,status) VALUES (?,?) ON CONFLICT(user_id) DO UPDATE SET status=excluded.status').bind(user.id,b.status).run();return json({ok:true});
  }
  if(path==='availability'&&method==='GET'){
   const own=await db.prepare('SELECT status FROM chat_availability WHERE user_id=?').bind(user.id).first();return json({status:own?.status||'available'});
  }
  if(path==='call-history'&&method==='GET'){
   const now=Date.now();const r=await db.prepare("SELECT c.id,c.caller,c.callee,c.kind,CASE WHEN c.state='ringing' AND c.updated<=? THEN 'missed' ELSE c.state END AS state,c.updated,p.username AS peer_name FROM chat_calls c LEFT JOIN chat_presence p ON p.user_id=CASE WHEN c.caller=? THEN c.callee ELSE c.caller END WHERE c.caller=? OR c.callee=? ORDER BY c.updated DESC LIMIT 100").bind(now-120000,user.id,user.id,user.id).all();return json({calls:r.results});
  }
  if(path==='calls'&&method==='GET'){
   const r=await db.prepare("SELECT * FROM chat_calls WHERE (caller=? OR callee=?) AND updated>? ORDER BY updated DESC LIMIT 30").bind(user.id,user.id,Date.now()-3600000).all();return json({calls:r.results});
  }
  if(path==='calls'&&method==='POST'){
   const b=await readBody(request,65536),now=Date.now();
   if(b.action==='invite'){
    if(typeof b.member!=='string'||b.member===user.id||!['audio','video'].includes(b.kind)||typeof b.offer!=='string'||b.offer.length>48000)return json({error:'Invitation invalide.'},400);
    if(!await db.prepare('SELECT user_id FROM chat_presence WHERE user_id=?').bind(b.member).first())return json({error:'Membre inconnu.'},404);
    if(!await chatAllowed(b.member))return json({error:'Appel privé non autorisé.'},403);
    const preference=await db.prepare('SELECT status FROM chat_availability WHERE user_id=?').bind(b.member).first();
    if(preference?.status==='dnd')return json({error:'Le correspondant ne souhaite pas être dérangé.'},409);
    const id=crypto.randomUUID();const result=await db.prepare("INSERT INTO chat_calls(id,caller,callee,kind,state,updated,offer) SELECT ?,?,?,?,'ringing',?,? WHERE NOT EXISTS (SELECT 1 FROM chat_calls WHERE (caller=? AND updated>?) OR (state='accepted' AND updated>? AND (caller IN (?,?) OR callee IN (?,?))) OR (state='ringing' AND updated>? AND (caller IN (?,?) OR callee IN (?,?))))").bind(id,user.id,b.member,b.kind,now,b.offer,user.id,now-3000,now-3600000,user.id,b.member,user.id,b.member,now-120000,user.id,b.member,user.id,b.member).run();if(!result.meta.changes)return json({error:'Correspondant occupé ou appel déjà en cours.'},429);return json({id},201);
   }
   if(typeof b.id!=='string')return json({error:'Appel invalide.'},400);
   let result;
   if(b.action==='accept'&&typeof b.answer==='string'&&b.answer.length<=48000)result=await db.prepare("UPDATE chat_calls SET state='accepted',answer=?,updated=? WHERE id=? AND callee=? AND state='ringing' AND updated>?").bind(b.answer,now,b.id,user.id,now-120000).run();
   else if(b.action==='decline')result=await db.prepare("UPDATE chat_calls SET state='declined',updated=? WHERE id=? AND callee=? AND state='ringing'").bind(now,b.id,user.id).run();
   else if(b.action==='end')result=await db.prepare("UPDATE chat_calls SET state='ended',updated=? WHERE id=? AND (caller=? OR callee=?) AND state IN ('ringing','accepted')").bind(now,b.id,user.id,user.id).run();
   else return json({error:'Action invalide.'},400);
   if(!result.meta.changes)return json({error:'Appel inaccessible ou expiré.'},404);return json({ok:true});
  }
  if(path==='members'&&method==='GET'){
   await db.prepare('INSERT INTO chat_presence(user_id,username,seen_at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET username=excluded.username,seen_at=excluded.seen_at').bind(user.id,String(user.username).slice(0,80),Date.now()).run();
   const r=await db.prepare("SELECT p.user_id AS id,p.username,p.seen_at,COALESCE(a.status,'available') AS status, EXISTS(SELECT 1 FROM chat_calls c WHERE c.state='accepted' AND c.updated>? AND (c.caller=p.user_id OR c.callee=p.user_id)) AS in_call FROM chat_presence p LEFT JOIN chat_availability a ON a.user_id=p.user_id WHERE p.user_id<>? ORDER BY p.username LIMIT 200").bind(Date.now()-3600000,user.id).all();return json({members:r.results.map(m=>({id:m.id,username:m.username,online:Date.now()-m.seen_at<45000,status:Date.now()-m.seen_at>=45000?'offline':m.in_call?'in_call':m.status}))});
  }
  if(path==='direct'&&method==='POST'){
   const b=await readBody(request);if(typeof b.member!=='string'||b.member===user.id)return json({error:'Membre invalide.'},400);
   const peer=await db.prepare('SELECT user_id FROM chat_presence WHERE user_id=?').bind(b.member).first();if(!peer)return json({error:'Membre introuvable.'},404);
   const [a,z]=[String(user.id),b.member].sort();const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([a,z])));const room='dm-'+Array.from(new Uint8Array(hash).slice(0,20),x=>x.toString(16).padStart(2,'0')).join('');
   await db.prepare('INSERT OR IGNORE INTO chat_direct(room_id,member_a,member_b) VALUES (?,?,?)').bind(room,a,z).run();
   await db.prepare("INSERT OR IGNORE INTO chat_rooms(id,name,description) VALUES (?,'Privé','Conversation privée')").bind(room).run();return json({room});
  }
  if(path==='rooms'&&method==='GET'){
   // peer : l'autre membre d'une conversation privée (pour lancer un appel depuis la conversation).
   // last_at : date du dernier message écrit par quelqu'un d'autre (pour les indicateurs de non-lus).
   const r=await db.prepare("SELECT r.id,COALESCE(p.username,r.name) AS name,r.description,CASE WHEN d.room_id IS NULL THEN NULL WHEN d.member_a=? THEN d.member_b ELSE d.member_a END AS peer,(SELECT m.created_at FROM chat_messages m WHERE m.room_id=r.id AND m.deleted_at IS NULL AND m.user_id<>? ORDER BY m.created_at DESC LIMIT 1) AS last_at FROM chat_rooms r LEFT JOIN chat_direct d ON d.room_id=r.id LEFT JOIN chat_presence p ON p.user_id=CASE WHEN d.member_a=? THEN d.member_b ELSE d.member_a END WHERE (d.room_id IS NULL AND r.id NOT LIKE 'dm-%') OR d.member_a=? OR d.member_b=? ORDER BY r.rowid").bind(user.id,user.id,user.id,user.id,user.id).all();return json({rooms:r.results});}
  if(path==='search'&&method==='GET'){
   const room=url.searchParams.get('room')||'general',q=(url.searchParams.get('q')||'').trim();
   if(q.length<2||q.length>100)return json({error:'Recherche : 2 à 100 caractères.'},400);
   if(!await canRead(room))return json({error:'Salon inaccessible.'},404);
   const r=await db.prepare('SELECT id,username,text,created_at FROM chat_messages WHERE room_id=? AND deleted_at IS NULL AND instr(lower(text),lower(?))>0 ORDER BY created_at DESC,id DESC LIMIT 50').bind(room,q).all();return json({messages:r.results});
  }
  if(path==='messages'&&method==='GET'){
   const p=url.searchParams,room=p.get('room')||'general',after=Number(p.get('after')||0),afterId=p.get('afterId')||'',before=Number(p.get('before')||0),beforeId=p.get('beforeId')||'',since=Number(p.get('since')||0),now=Date.now();
   const stamp=n=>Number.isSafeInteger(n)&&n>=0,ident=x=>!x||/^[a-zA-Z0-9-]{1,64}$/.test(x);
   if(!/^[a-z0-9-]{1,48}$/.test(room)||!stamp(after)||!stamp(before)||!stamp(since)||!ident(afterId)||!ident(beforeId))return json({error:'Paramètres invalides.'},400);
   if(!await canRead(room))return json({error:'Salon inaccessible.'},404);
   const columns='SELECT id,room_id,text,created_at,username,user_id FROM chat_messages WHERE room_id=? AND deleted_at IS NULL';
   let messages,more=false;
   if(before){
    // Page précédente : les 50 messages qui précèdent le plus ancien déjà affiché.
    const r=await db.prepare(columns+' AND (created_at<? OR (created_at=? AND id<?)) ORDER BY created_at DESC,id DESC LIMIT 51').bind(room,before,before,beforeId).all();
    more=r.results.length>50;messages=r.results.slice(0,50).reverse();
   }else if(!after&&!afterId){
    // Ouverture d'une conversation : les 100 messages les plus récents, pas les 100 premiers.
    const r=await db.prepare(columns+' ORDER BY created_at DESC,id DESC LIMIT 101').bind(room).all();
    more=r.results.length>100;messages=r.results.slice(0,100).reverse();
   }else{
    const r=await db.prepare(columns+' AND (created_at>? OR (created_at=? AND id>?)) ORDER BY created_at,id LIMIT 100').bind(room,after,after,afterId).all();messages=r.results;
   }
   // Messages retirés par la modération depuis le dernier passage du client : il les efface sans recharger la page.
   const removed=since?(await db.prepare('SELECT id FROM chat_messages WHERE room_id=? AND deleted_at>? LIMIT 200').bind(room,since).all()).results.map(x=>x.id):[];
   // Qui est en train d'écrire ici (hors soi-même). Sans la table (migration 0008 non appliquée), la liste reste vide.
   let typing=[];try{typing=(await db.prepare('SELECT username FROM chat_typing WHERE room_id=? AND at>? AND user_id<>? ORDER BY at LIMIT 5').bind(room,now-6000,user.id).all()).results.map(x=>x.username);}catch{}
   // Messages modifiés : la marque « modifié » pour ceux qu'on renvoie, et le nouveau texte de ceux modifiés depuis le dernier passage.
   // Sans la table (migration 0010 non appliquée), rien n'est marqué et le reste fonctionne.
   let edited=[];
   try{
    if(messages.length){const marks=new Map((await db.prepare('SELECT message_id,edited_at FROM chat_edits WHERE room_id=? AND edited_at>=? LIMIT 500').bind(room,messages[0].created_at).all()).results.map(x=>[x.message_id,x.edited_at]));for(const m of messages)if(marks.has(m.id))m.edited_at=marks.get(m.id);}
    if(since)edited=(await db.prepare('SELECT m.id,m.text,e.edited_at FROM chat_edits e JOIN chat_messages m ON m.id=e.message_id WHERE e.room_id=? AND e.edited_at>? AND m.deleted_at IS NULL LIMIT 100').bind(room,since).all()).results;
   }catch{}
   return json({messages,more,removed,now,typing,edited});
  }
  if(path==='messages'&&method==='POST'){
   const b=await readBody(request),room=String(b.room||''),message=String(b.text||'').trim();if(!/^[a-z0-9-]{1,48}$/.test(room)||!message||message.length>2000)return json({error:'Message invalide (maximum 2 000 caractères).'},400);
   if(!await canRead(room))return json({error:'Salon introuvable.'},404);
   let pushPeer=null;
   if(room.startsWith('dm-')){
    const direct=await db.prepare('SELECT member_a,member_b FROM chat_direct WHERE room_id=? AND (member_a=? OR member_b=?)').bind(room,user.id,user.id).first();
    if(!direct)return json({error:'Salon introuvable.'},404);
    pushPeer=direct.member_a===user.id?direct.member_b:direct.member_a;
    if(!await chatAllowed(pushPeer))return json({error:'Envoi privé non autorisé.'},403);
   }
   const now=Date.now(),id=crypto.randomUUID();const result=await db.prepare('INSERT INTO chat_messages(id,room_id,user_id,username,text,created_at) SELECT ?,?,?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM chat_messages WHERE user_id=? AND created_at>?)').bind(id,room,user.id,String(user.username).slice(0,80),message,now,user.id,now-1000).run();
   if(!result.meta.changes)return json({error:'Un message par seconde maximum.'},429);
   try{await db.prepare('DELETE FROM chat_typing WHERE room_id=? AND user_id=?').bind(room,user.id).run();}catch{}
   if(pushPeer&&env.CHAT_PUSH_DELIVERY&&typeof waitUntil==='function'){
    const task=Promise.resolve().then(()=>env.CHAT_PUSH_DELIVERY.notifyPrivateMessage(user.id,pushPeer)).catch(()=>false);
    try{waitUntil(task);}catch{}
   }
   return json({ok:true},201);
  }
  if(['meeting-join','meeting-poll','meeting-signal','meeting-leave'].includes(path)&&method==='POST'){
   // Réunions à plusieurs en maillage WebRTC : chaque participant est relié directement aux autres (MEETING_MAX au plus).
   // Le serveur ne transporte aucun média : il tient la présence et relaie les offres et réponses SDP.
   const b=await readBody(request,65536),meeting=typeof b.id==='string'&&/^[a-zA-Z0-9-]{1,64}$/.test(b.id)?b.id:null,now=Date.now();
   if(!meeting)return json({error:'Réunion invalide.'},400);
   if(path==='meeting-leave'){
    await db.prepare('DELETE FROM chat_meeting_peers WHERE meeting_id=? AND user_id=?').bind(meeting,user.id).run();
    await db.prepare('DELETE FROM chat_meeting_signals WHERE meeting_id=? AND (sender=? OR recipient=?)').bind(meeting,user.id,user.id).run();
    return json({ok:true});
   }
   if(path==='meeting-join'){
    // Seules les réunions ouvertes que Networks me connaît (hôte ou invité) sont accessibles.
    if(!env.NETWORKS)return json({error:'Networks non configuré.'},503);
    const origin='https://warlike-networks.pages.dev';
    const r=await env.NETWORKS.fetch(new Request(origin+'/api/meetings',{headers:{origin,cookie:'__Host-warlike_networks='+readCookie(request)},redirect:'manual'}));
    if(!r.ok)return json({error:'Réunions indisponibles.'},503);
    const list=(await r.json()).meetings,found=Array.isArray(list)?list.find(m=>m&&m.id===meeting):null;
    if(!found||found.closed_at)return json({error:'Réunion introuvable ou terminée.'},404);
    await db.prepare('DELETE FROM chat_meeting_peers WHERE seen_at<?').bind(now-3600000).run();
    await db.prepare('DELETE FROM chat_meeting_signals WHERE created_at<?').bind(now-120000).run();
    const joined=await db.prepare('INSERT INTO chat_meeting_peers(meeting_id,user_id,username,seen_at) SELECT ?,?,?,? WHERE EXISTS(SELECT 1 FROM chat_meeting_peers WHERE meeting_id=? AND user_id=?) OR (SELECT COUNT(*) FROM chat_meeting_peers WHERE meeting_id=? AND seen_at>?)<? ON CONFLICT(meeting_id,user_id) DO UPDATE SET username=excluded.username,seen_at=excluded.seen_at').bind(meeting,user.id,String(user.username).slice(0,80),now,meeting,user.id,meeting,now-15000,MEETING_MAX).run();
    if(!joined.meta.changes)return json({error:'Réunion complète ('+MEETING_MAX+' participants au plus).'},409);
    return json({ok:true,title:String(found.title||'Réunion').slice(0,120),host:found.host_id===user.id,max:MEETING_MAX});
   }
   const present=await db.prepare('SELECT seen_at FROM chat_meeting_peers WHERE meeting_id=? AND user_id=? AND seen_at>?').bind(meeting,user.id,now-30000).first();
   if(!present)return json({error:'Rejoins d’abord la réunion.'},403);
   if(path==='meeting-signal'){
    // hello : « je viens d'arriver, reprends la connexion avec moi » ; offer / answer : description SDP complète.
    const hello=b.kind==='hello';
    if(typeof b.to!=='string'||b.to===user.id||!['hello','offer','answer'].includes(b.kind)||(!hello&&(typeof b.sdp!=='string'||!b.sdp||b.sdp.length>48000)))return json({error:'Signal invalide.'},400);
    if(!await db.prepare('SELECT 1 AS here FROM chat_meeting_peers WHERE meeting_id=? AND user_id=? AND seen_at>?').bind(meeting,b.to,now-30000).first())return json({error:'Participant absent.'},404);
    await db.prepare('DELETE FROM chat_meeting_signals WHERE meeting_id=? AND sender=? AND recipient=? AND kind=?').bind(meeting,user.id,b.to,b.kind).run();
    await db.prepare('INSERT INTO chat_meeting_signals(meeting_id,sender,recipient,kind,sdp,created_at) VALUES (?,?,?,?,?,?)').bind(meeting,user.id,b.to,b.kind,hello?'':b.sdp,now).run();
    return json({ok:true},201);
   }
   if(now-present.seen_at>=4000)await db.prepare('UPDATE chat_meeting_peers SET seen_at=? WHERE meeting_id=? AND user_id=?').bind(now,meeting,user.id).run();
   const peers=(await db.prepare('SELECT user_id AS id,username FROM chat_meeting_peers WHERE meeting_id=? AND user_id<>? AND seen_at>? ORDER BY user_id').bind(meeting,user.id,now-15000).all()).results;
   const signals=(await db.prepare('SELECT id,sender,kind,sdp FROM chat_meeting_signals WHERE meeting_id=? AND recipient=? AND created_at>? ORDER BY id LIMIT 20').bind(meeting,user.id,now-60000).all()).results;
   if(signals.length)await db.prepare('DELETE FROM chat_meeting_signals WHERE meeting_id=? AND recipient=? AND id<=?').bind(meeting,user.id,signals.at(-1).id).run();
   return json({me:user.id,peers,signals:signals.map(x=>({from:x.sender,kind:x.kind,sdp:x.sdp}))});
  }
  if(path==='typing'&&method==='POST'){
   // Signale une saisie en cours. Au plus une écriture toutes les deux secondes par membre et par conversation.
   const b=await readBody(request),room=String(b.room||'');if(!/^[a-z0-9-]{1,48}$/.test(room))return json({error:'Salon invalide.'},400);
   if(!await canRead(room))return json({error:'Salon introuvable.'},404);
   if(room.startsWith('dm-')){
    const direct=await db.prepare('SELECT member_a,member_b FROM chat_direct WHERE room_id=?').bind(room).first();
    if(!direct||!await chatAllowed(direct.member_a===user.id?direct.member_b:direct.member_a))return json({error:'Échange privé non autorisé.'},403);
   }
   await db.prepare('INSERT INTO chat_typing(room_id,user_id,username,at) VALUES (?,?,?,?) ON CONFLICT(room_id,user_id) DO UPDATE SET username=excluded.username,at=excluded.at WHERE excluded.at-chat_typing.at>=2000').bind(room,user.id,String(user.username).slice(0,80),Date.now()).run();
   return json({ok:true});
  }
  if(path==='room-create'&&method==='POST'){
   // Nouveau canal public, réservé au propriétaire. L'identifiant est dérivé du nom ; « dm- » reste réservé aux conversations privées.
   if(user.role!=='owner')return json({error:'Réservé au propriétaire.'},403);
   const b=await readBody(request),name=typeof b.name==='string'?b.name.trim().replace(/\s+/g,' '):'',description=typeof b.description==='string'?b.description.trim().slice(0,90):'';
   const id=name.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-+|-+$/g,'').slice(0,48);
   if(name.length<2||name.length>28||!id||id==='dm'||id.startsWith('dm-'))return json({error:'Nom de canal invalide (2 à 28 caractères, lettres ou chiffres).'},400);
   const r=await db.prepare('INSERT OR IGNORE INTO chat_rooms(id,name,description) VALUES (?,?,?)').bind(id,name,description).run();
   if(!r.meta.changes)return json({error:'Ce canal existe déjà.'},409);
   return json({room:id},201);
  }
  if(path==='edit'&&method==='POST'){
   // Chacun peut corriger ses propres messages ; les autres membres voient le nouveau texte et la mention « modifié ».
   const b=await readBody(request),text=typeof b.text==='string'?b.text.trim():'';
   if(typeof b.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(b.id)||!text||text.length>2000)return json({error:'Modification invalide (maximum 2 000 caractères).'},400);
   const message=await db.prepare('SELECT room_id FROM chat_messages WHERE id=? AND user_id=? AND deleted_at IS NULL').bind(b.id,user.id).first();
   if(!message||!await canRead(message.room_id))return json({error:'Message introuvable.'},404);
   if(message.room_id.startsWith('dm-')){
    const direct=await db.prepare('SELECT member_a,member_b FROM chat_direct WHERE room_id=?').bind(message.room_id).first();
    if(!direct||!await chatAllowed(direct.member_a===user.id?direct.member_b:direct.member_a))return json({error:'Envoi privé non autorisé.'},403);
   }
   const now=Date.now();
   // La marque d'abord : si elle ne peut pas être enregistrée, le texte n'est pas changé en silence.
   await db.prepare('INSERT INTO chat_edits(message_id,room_id,edited_at) VALUES (?,?,?) ON CONFLICT(message_id) DO UPDATE SET edited_at=excluded.edited_at').bind(b.id,message.room_id,now).run();
   await db.prepare('UPDATE chat_messages SET text=? WHERE id=? AND user_id=? AND deleted_at IS NULL').bind(text,b.id,user.id).run();
   return json({ok:true,edited_at:now});
  }
  if(path==='retract'&&method==='POST'){
   // Chacun peut retirer ses propres messages, y compris en conversation privée.
   const b=await readBody(request);if(typeof b.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(b.id))return json({error:'Message invalide.'},400);
   const r=await db.prepare('UPDATE chat_messages SET deleted_at=?,deleted_by=? WHERE id=? AND user_id=? AND deleted_at IS NULL').bind(Date.now(),user.id,b.id,user.id).run();
   if(!r.meta.changes)return json({error:'Message introuvable.'},404);return json({ok:true});
  }
  if(path==='reactions'&&method==='GET'){
   const room=url.searchParams.get('room')||'',after=Number(url.searchParams.get('after')||0);
   if(!/^[a-z0-9-]{1,48}$/.test(room)||!Number.isSafeInteger(after)||after<0)return json({error:'Paramètres invalides.'},400);
   if(!await canRead(room))return json({error:'Salon inaccessible.'},404);
   const r=await db.prepare('SELECT x.message_id,x.emoji,COUNT(*) AS count,MAX(x.user_id=?) AS mine FROM chat_reactions x JOIN chat_messages m ON m.id=x.message_id WHERE m.room_id=? AND m.created_at>=? AND m.deleted_at IS NULL GROUP BY x.message_id,x.emoji ORDER BY MIN(x.created_at),MIN(x.rowid) LIMIT 1000').bind(user.id,room,after).all();
   return json({reactions:r.results.map(x=>({message_id:x.message_id,emoji:x.emoji,count:x.count,mine:!!x.mine}))});
  }
  if(path==='react'&&method==='POST'){
   // Bascule : une seconde demande identique retire la réaction.
   const b=await readBody(request);if(typeof b.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(b.id)||!REACTIONS.includes(b.emoji))return json({error:'Réaction invalide.'},400);
   const message=await db.prepare('SELECT room_id FROM chat_messages WHERE id=? AND deleted_at IS NULL').bind(b.id).first();
   if(!message||!await canRead(message.room_id))return json({error:'Message introuvable.'},404);
   if(message.room_id.startsWith('dm-')){
    const direct=await db.prepare('SELECT member_a,member_b FROM chat_direct WHERE room_id=?').bind(message.room_id).first();
    if(!direct||!await chatAllowed(direct.member_a===user.id?direct.member_b:direct.member_a))return json({error:'Réaction privée non autorisée.'},403);
   }
   const removed=await db.prepare('DELETE FROM chat_reactions WHERE message_id=? AND user_id=? AND emoji=?').bind(b.id,user.id,b.emoji).run();
   if(!removed.meta.changes)await db.prepare('INSERT OR IGNORE INTO chat_reactions(message_id,user_id,emoji,created_at) VALUES (?,?,?,?)').bind(b.id,user.id,b.emoji,Date.now()).run();
   return json({ok:true,active:!removed.meta.changes});
  }
  if(path==='moderate'&&method==='POST'){
   if(user.role!=='owner')return json({error:'Réservé au propriétaire.'},403);const b=await readBody(request);if(typeof b.id!=='string'||!/^[a-zA-Z0-9-]{1,64}$/.test(b.id))return json({error:'Message invalide.'},400);
   const now=Date.now();const r=await db.prepare('UPDATE chat_messages SET deleted_at=?,deleted_by=? WHERE id=? AND deleted_at IS NULL AND room_id NOT LIKE \'dm-%\' AND room_id NOT IN (SELECT room_id FROM chat_direct)').bind(now,user.id,b.id).run();if(!r.meta.changes)return json({error:'Message introuvable.'},404);return json({ok:true});
  }
  return json({error:'Route introuvable.'},404);
 }catch(e){if(e instanceof SyntaxError)return json({error:'JSON invalide.'},400);if(e.message==='size')return json({error:'Requête trop volumineuse.'},413);if(e.message==='format')return json({error:'Requête invalide.'},400);return json({error:'Service temporairement indisponible.'},503);}
}
