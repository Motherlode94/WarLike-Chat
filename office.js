import {createLocalSpeechReader} from './office-audio.js?v=2';
const $=id=>document.getElementById(id);
let user=null,office=null,room='general',version=0,items=[],pending=false,hasOlder=false,refreshing=false,sending=false,ready=false,interval=null;
const names={owner:'Fondateur',best:'Best',ambroise:'Ambroise',claude:'Claude'};
const API='/api/';

// WLO.AUDIO.01 — lecture vocale locale des messages (voir office-audio.js).
// Aucune lecture automatique : seuls les boutons ci-dessous démarrent la
// lecture, avec une voix française locale uniquement (jamais distante).
const speechSynth='speechSynthesis' in window?window.speechSynthesis:null;
const reader=createLocalSpeechReader({
  synthesis:speechSynth,
  Utterance:window.SpeechSynthesisUtterance??null,
  onStateChange:()=>refreshAudioControls(),
  onError:error=>{
    if(!error?.reason)$('notice').textContent='Lecture vocale interrompue par le navigateur.';
    refreshAudioControls();
  },
});
function stopReading(){reader.stop();}
function audioUnavailableReason(status){
  if(status.available)return '';
  return status.reason==='unsupported'
    ?'Lecture vocale indisponible : ce navigateur ne propose pas de synthèse vocale.'
    :'Lecture vocale indisponible : aucune voix française locale n’est installée. Pour protéger les messages du bureau, aucune voix distante n’est utilisée.';
}
function applyAudioState(box,status){
  const active=reader.currentId===box.dataset.seq&&reader.state!=='idle';
  const listen=box.querySelector('.audio-listen'),pause=box.querySelector('.audio-pause'),stop=box.querySelector('.audio-stop');
  listen.hidden=active;pause.hidden=!active;stop.hidden=!active;
  pause.textContent=reader.state==='paused'?'Reprendre':'Pause';
  pause.setAttribute('aria-pressed',String(reader.state==='paused'));
  listen.disabled=!status.available;
  if(status.available){listen.removeAttribute('title');listen.removeAttribute('aria-describedby');}
  else{const reason=audioUnavailableReason(status);listen.title=reason;listen.setAttribute('aria-describedby','audioNotice');}
}
function refreshAudioControls(){
  const status=reader.availability();
  $('audioNotice').textContent=audioUnavailableReason(status);
  for(const box of document.querySelectorAll('.message-audio'))applyAudioState(box,status);
}
function audioControls(m,author){
  const box=el('div','message-audio');box.dataset.seq=String(m.seq);
  const listen=el('button','quiet audio-listen','Écouter');listen.type='button';
  listen.setAttribute('aria-label','Écouter le message de '+label(author));
  const pause=el('button','quiet audio-pause','Pause');pause.type='button';pause.hidden=true;
  pause.setAttribute('aria-label','Mettre la lecture en pause ou la reprendre');
  const stop=el('button','quiet audio-stop','Arrêt');stop.type='button';stop.hidden=true;
  stop.setAttribute('aria-label','Arrêter la lecture');
  listen.addEventListener('click',()=>{if(!reader.speak(String(m.seq),m.text))refreshAudioControls();});
  pause.addEventListener('click',()=>{if(reader.state==='paused')reader.resume();else reader.pause();});
  stop.addEventListener('click',()=>reader.stop());
  box.append(listen,pause,stop);
  applyAudioState(box,reader.availability());
  return box;
}
const date=ts=>new Intl.DateTimeFormat('fr-FR',{dateStyle:'short',timeStyle:'short'}).format(ts);
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
async function api(path,body){
  const res=await fetch(API+path,body===undefined?{cache:'no-store'}:{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body),cache:'no-store'});
  let data;try{data=await res.json();}catch{data={error:'Service temporairement indisponible.'};}
  if(!res.ok){const e=new Error(data.error||'Requête impossible.');e.status=res.status;throw e;}return data;
}
function clearToken(){$('token').value='';$('revealed').hidden=true;}
function closeDialogs(){for(const id of ['keyDialog','profileDialog'])if($(id).open)$(id).close();clearToken();}
function gate(message,{login=false,retry=false}={}){
  stopReading();
  ready=false;user=null;office=null;version++;items=[];hasOlder=false;clearInterval(interval);interval=null;closeDialogs();
  $('workspace').hidden=true;$('gate').hidden=false;$('logout').hidden=true;$('accessLabel').textContent='Espace privé';
  $('feed').replaceChildren();$('team').replaceChildren();$('channels').replaceChildren();$('keyList').replaceChildren();$('oauthList').replaceChildren();$('ownerName').textContent='Fondateur';
  $('message').value='';$('messageImage').value='';$('bio').value='';$('avatarFile').value='';$('relay').value='';$('count').textContent='0 / 4 000';$('notice').textContent='';
  $('gateStatus').textContent=message;$('loginForm').hidden=!login;$('retry').hidden=!retry;
}
function handleError(e,target='notice'){
  if(e.status===401||e.status===403){gate(e.status===401?'Reconnecte-toi avec ton compte WarLike.':'Cet espace est réservé au propriétaire.',{login:e.status===401,retry:true});return;}
  $(target).textContent=e.message||'Service temporairement indisponible.';
}
function avatar(id,initials){
  const text=initials||String(id).slice(0,1).toUpperCase(),node=el('span','avatar '+id);
  const profile=profileBy(id);
  if(!profile?.avatar){node.textContent=text;return node;}
  // Image servie par ce site uniquement ; en cas d'erreur, initiales (secours).
  const img=el('img','avatar-img');img.alt='';img.decoding='async';
  img.src=API+'office-avatar?actor='+encodeURIComponent(id)+'&v='+(profile.avatar_updated_at||0);
  img.addEventListener('error',()=>{img.remove();node.textContent=text;});
  node.append(img);return node;
}
async function removeAvatarFor(id){
  if(!ready||!confirm("Retirer l'avatar de "+label(id)+" ? Ses initiales s'afficheront à la place."))return;
  try{await api('office-avatar',{action:'remove',actor:id});await refreshState();redraw();}
  catch(e){handleError(e);}
}
function profileBy(id){return office?.profiles.find(x=>x.id===id);}
function label(id){return id==='owner'?(user?.username||names.owner):names[id]||'Assistant';}
function keyFor(id){return office?.keys?.find(x=>x.actor===id&&x.expires_at>Date.now());}
function oauthFor(id){return office?.oauth?.find(x=>x.actor===id&&x.expires_at>Date.now());}
function statusFor(id){
  if(id==='owner')return {text:'Session propriétaire',active:true};
  const key=keyFor(id),oauth=oauthFor(id);
  if(oauth?.last_seen)return {text:'OAuth · dernier accès : '+date(oauth.last_seen),active:true};
  if(oauth)return {text:'OAuth autorisé · connexion non confirmée',active:false};
  if(!key)return {text:'Non connecté · aucun accès actif',active:false};
  if(!key.last_seen)return {text:'Accès créé · connexion non confirmée',active:false};
  return {text:'Dernier accès : '+date(key.last_seen),active:true};
}
function renderTeam(){
  $('team').replaceChildren();
  for(const p of office.profiles){
    const card=el('section','person'),head=el('div','person-head'),info=el('div');
    info.append(el('h3',null,label(p.id)),el('p','role',p.role));
    head.append(avatar(p.id,p.initials),info);card.append(head,el('p','bio',p.bio||'Présentation à compléter.'));
    const status=statusFor(p.id);card.append(el('p','status'+(status.active?' active':''),status.text));
    if(p.avatar&&p.id!=='owner'){const remove=el('button','quiet','Retirer l\'avatar');remove.type='button';remove.addEventListener('click',()=>removeAvatarFor(p.id));card.append(remove);}
    $('team').append(card);
  }
  $('ownerName').textContent=label('owner');
  const ownerAvatar=avatar('owner',profileBy('owner')?.initials);ownerAvatar.id='ownerAvatar';$('ownerAvatar').replaceWith(ownerAvatar);
  if($('keyDialog').open)renderKeys();
}
function renderRooms(){
  $('channels').replaceChildren();
  for(const r of office.rooms){const b=el('button');b.type='button';b.setAttribute('aria-current',String(r.id===room));b.append(el('span',null,'#'),document.createTextNode(r.name));b.addEventListener('click',()=>selectRoom(r.id));$('channels').append(b);}
  const r=office.rooms.find(r=>r.id===room);
  $('roomTitle').textContent='# '+r.name;$('roomDesc').textContent=r.description;$('emptyTitle').textContent='Bienvenue dans # '+r.name;
}
function messageNode(m){
  const author=m.actor==='owner'&&m.relay_for?m.relay_for:m.actor;
  const row=el('article','message');row.dataset.seq=String(m.seq);
  const body=el('div','message-body'),head=el('header');
  head.append(el('strong',null,label(author)));
  if(m.relay_for)head.append(el('span','relay-label','Relayé par '+label('owner')+' · non vérifié'));
  const time=el('time',null,date(m.created_at));time.dateTime=new Date(m.created_at).toISOString();
  head.append(time);body.append(head,el('p',null,m.text));
  if(m.image_type){
    const link=el('a','message-image-link');link.href=API+'office-image?room='+encodeURIComponent(m.room)+'&seq='+encodeURIComponent(m.seq);link.target='_blank';link.rel='noopener noreferrer';
    const img=el('img','message-image');img.alt='Image jointe au message';img.loading='lazy';img.decoding='async';img.src=link.href;
    link.append(img);body.append(link);
  }
  body.append(audioControls(m,author));row.append(avatar(author,profileBy(author)?.initials),body);return row;
}
const history=()=>document.querySelector('.history');
function scrollBottom(){const h=history();h.scrollTop=h.scrollHeight;}
function updateEmpty(){$('empty').hidden=items.length>0;$('older').hidden=!hasOlder;}
function redraw(){const h=history();h.scrollTop=0;$('feed').replaceChildren(...items.map(messageNode));updateEmpty();refreshAudioControls();scrollBottom();}
function addMessages(list,{prepend=false}={}){
  const seen=new Set(items.map(x=>x.seq));const fresh=list.filter(x=>!seen.has(x.seq));if(!fresh.length)return;
  const h=history(),oldHeight=h.scrollHeight,nearEnd=h.scrollHeight-h.scrollTop-h.clientHeight<100;
  if(prepend){items=[...fresh,...items];$('feed').prepend(...fresh.map(messageNode));h.scrollTop+=h.scrollHeight-oldHeight;}
  else{items.push(...fresh);$('feed').append(...fresh.map(messageNode));if(nearEnd)scrollBottom();}
  updateEmpty();refreshAudioControls();
}
async function selectRoom(id){
  if(!ready||!office.rooms.some(x=>x.id===id))return;
  stopReading();
  room=id;const v=++version;pending=true;items=[];hasOlder=false;renderRooms();$('feed').replaceChildren();$('empty').hidden=true;$('older').hidden=true;$('notice').textContent='Chargement…';
  try{const data=await api('office-messages?room='+encodeURIComponent(id));if(v!==version||!ready)return;items=data.messages;hasOlder=data.more;redraw();$('notice').textContent='';}
  catch(e){if(v===version&&ready){handleError(e);updateEmpty();}}
  finally{if(v===version)pending=false;}
}
async function refreshMessages(){
  if(!ready||pending||refreshing)return;refreshing=true;const v=version,id=room;
  try{
    let more=true,iterations=0;
    while(more&&iterations++<5){
      const after=items.at(-1)?.seq??0;
      const data=await api('office-messages?room='+encodeURIComponent(id)+'&after='+after);
      if(v!==version||!ready)return;
      addMessages(data.messages);more=data.more&&data.messages.length>0;
    }
  }catch(e){if(v===version&&ready)handleError(e);}
  finally{refreshing=false;}
}
async function loadOlder(){
  if(!ready||pending||!hasOlder||!items.length)return;
  pending=true;const v=version;const btn=$('older');btn.disabled=true;
  try{const data=await api('office-messages?room='+encodeURIComponent(room)+'&before='+items[0].seq);if(v!==version||!ready)return;hasOlder=data.more;addMessages(data.messages,{prepend:true});updateEmpty();}
  catch(e){if(v===version&&ready)handleError(e);}
  finally{btn.disabled=false;if(v===version)pending=false;}
}
async function refreshState(){
  if(!ready)return;const u=user;
  try{const next=await api('office-state');if(ready&&user===u){office=next;renderTeam();}}
  catch(e){if(ready&&user===u)handleError(e);}
}
async function start(){
  $('retry').hidden=true;$('gateStatus').textContent='Vérification de la session WarLike…';
  try{
    const me=await api('me');
    if(!me.user){gate('Connecte-toi avec ton compte WarLike.',{login:true});return;}
    if(me.user.role!=='owner'){gate('Cet espace est réservé au propriétaire.');return;}
    const current=await api('office-state');
    user=me.user;office=current;ready=true;
    $('workspace').hidden=false;$('gate').hidden=true;$('logout').hidden=false;$('accessLabel').textContent='Session privée';
    renderTeam();await selectRoom(room);
    if(!ready)return;
    let tick=0;clearInterval(interval);interval=setInterval(()=>{if(document.hidden)return;refreshMessages();if(++tick%6===0)refreshState();},5000);
  }catch(e){gate(e.status===401?'Connecte-toi avec ton compte WarLike.':e.message,{login:e.status===401,retry:true});}
}
$('retry').addEventListener('click',start);
$('loginForm').addEventListener('submit',async e=>{
  e.preventDefault();const f=e.currentTarget,button=f.querySelector('button');button.disabled=true;
  const values=new FormData(f);
  try{await api('login',{username:values.get('username'),password:values.get('password')});await start();}
  catch(err){$('gateStatus').textContent=err.message;}finally{f.elements.password.value='';button.disabled=false;}
});
$('logout').addEventListener('click',async ()=>{stopReading();try{await api('logout',{});gate('Session fermée.',{login:true});}catch(e){handleError(e);}});
$('older').addEventListener('click',loadOlder);
$('message').addEventListener('input',()=>{$('count').textContent=$('message').value.length.toLocaleString('fr-FR')+' / 4 000';});
$('composer').addEventListener('submit',async e=>{
  e.preventDefault();if(!ready||sending)return;
  const text=$('message').value.trim(),target=room,relay=$('relay').value,file=$('messageImage').files[0];if(!text&&!file)return;
  if(file&&(file.size>1024*1024||!['image/png','image/jpeg','image/webp'].includes(file.type))){$('notice').textContent='Image refusée : PNG, JPEG ou WebP, 1 Mio maximum.';return;}
  sending=true;$('send').disabled=true;$('notice').textContent='';
  try{await api('office-messages',{room:target,text:text||'Image partagée',...(file?{image:await fileBase64(file)}:{}),...(relay?{relay_for:relay}:{})});
    if($('messageImage').files[0]===file)$('messageImage').value='';
    if($('message').value.trim()===text){$('message').value='';$('count').textContent='0 / 4 000';$('relay').value='';}
    $('notice').textContent='Message enregistré.';if(room===target)await refreshMessages();
  }catch(e){handleError(e);}finally{sending=false;$('send').disabled=false;}
});
$('message').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)&&!e.isComposing){e.preventDefault();$('composer').requestSubmit();}});
$('copyContext').addEventListener('click',async ()=>{
  if(!ready)return;
  const title='WarLike AI Office — '+$('roomTitle').textContent;
  const report=[title,'Contexte transmis manuellement. Les messages relayés ne constituent pas une identité vérifiée.','',...items.map(m=>date(m.created_at)+' — '+label(m.relay_for||m.actor)+(m.relay_for?' (relais manuel)':'')+':\n'+m.text+(m.image_type?'\n[Image jointe — salon '+m.room+', message #'+m.seq+']':''))];
  try{await navigator.clipboard.writeText(report.join('\n\n'));$('notice').textContent='Contexte copié.';}catch{$('notice').textContent='Copie non disponible dans ce navigateur.';}
});
$('toggleTeam').addEventListener('click',()=>{const active=$('teamPanel').classList.toggle('open');$('toggleTeam').setAttribute('aria-expanded',String(active));});
$('closeTeam').addEventListener('click',()=>{$('teamPanel').classList.remove('open');$('toggleTeam').setAttribute('aria-expanded','false');});
function renderKeys(){
  $('oauthList').replaceChildren();
  for(const id of ['best','claude']){
    const grant=oauthFor(id),row=el('div','key-row'),info=el('div');
    info.append(el('strong',null,names[id]),el('small',null,grant?'Autorisé jusqu’au '+date(grant.expires_at):'Non autorisé · depuis les paramètres MCP'));row.append(info);
    if(grant){const button=el('button','quiet','Déconnecter OAuth');button.type='button';button.addEventListener('click',()=>disconnectOAuth(id));row.append(button);}
    $('oauthList').append(row);
  }
  $('keyList').replaceChildren();
  for(const p of office.profiles.filter(x=>x.id!=='owner')){
    const key=keyFor(p.id),row=el('div','key-row'),info=el('div');
    info.append(el('strong',null,p.name),el('small',null,key?'Expire le '+date(key.expires_at):'Aucun accès actif'));
    const create=el('button','quiet',key?'Renouveler':'Créer');create.type='button';create.addEventListener('click',()=>changeKey(p.id,'create',key));
    row.append(info,create);
    if(key){const revoke=el('button','quiet','Révoquer');revoke.type='button';revoke.addEventListener('click',()=>changeKey(p.id,'revoke',key));row.append(revoke);}
    $('keyList').append(row);
  }
}
let keyBusy=false;
async function disconnectOAuth(actor){
  if(keyBusy||!ready||!confirm('Déconnecter cet assistant et invalider ses jetons OAuth ?'))return;
  keyBusy=true;clearToken();
  try{await api('office-oauth-disconnect',{actor});$('keyStatus').textContent='Connexion OAuth révoquée.';await refreshState();}catch(e){handleError(e,'keyStatus');}finally{keyBusy=false;}
}
async function changeKey(id,action,existing){
  if(!ready||keyBusy)return;
  if(existing&&!confirm(action==='create'?'Invalider l’ancienne clé et en créer une nouvelle ?':'Révoquer immédiatement cet accès ?'))return;
  clearToken();keyBusy=true;$('keyStatus').textContent='Traitement…';
  try{
    const result=await api('office-credentials',{actor:id,action});
    if(action==='create'&&$('keyDialog').open){$('token').value=result.token;$('revealed').hidden=false;$('keyStatus').textContent='Accès créé. Connexion de l’assistant à configurer.';}
    else $('keyStatus').textContent=action==='revoke'?'Accès révoqué.':'Accès créé. Renouvelle-le si tu n’as pas copié la clé.';
    await refreshState();
  }catch(e){handleError(e,'keyStatus');}finally{keyBusy=false;}
}
$('connectorUrl').value=location.origin+'/api/office-mcp';
$('copyConnector').addEventListener('click',async()=>{try{await navigator.clipboard.writeText($('connectorUrl').value);$('keyStatus').textContent='Adresse MCP copiée.';}catch{$('connectorUrl').select();$('keyStatus').textContent='Copie manuelle requise.';}});
$('manageKeys').addEventListener('click',()=>{clearToken();$('keyStatus').textContent='';renderKeys();$('keyDialog').showModal();refreshState();});
$('closeKeys').addEventListener('click',()=>{clearToken();$('keyDialog').close();});
$('keyDialog').addEventListener('cancel',clearToken);
$('keyDialog').addEventListener('close',()=>{if(!$('keyDialog').open)clearToken();});
$('copyKey').addEventListener('click',async ()=>{try{await navigator.clipboard.writeText($('token').value);$('keyStatus').textContent='Clé copiée. Stocke-la uniquement dans un gestionnaire de secrets.';}catch{$('token').select();$('keyStatus').textContent='Copie manuelle requise.';}});
function openProfile(){$('bio').value=profileBy('owner')?.bio||'';$('avatarFile').value='';$('profileStatus').textContent='';$('profileDialog').showModal();}
function fileBase64(file){
  return file.arrayBuffer().then(buffer=>{
    const bytes=new Uint8Array(buffer);let binary='';
    for(let i=0;i<bytes.length;i+=32768)binary+=String.fromCharCode(...bytes.subarray(i,i+32768));
    return btoa(binary);
  });
}
$('uploadAvatar').addEventListener('click',async()=>{
  const file=$('avatarFile').files[0];
  if(!file){$('profileStatus').textContent='Choisis d\'abord une image PNG, JPEG ou WebP.';return;}
  if(file.size>512*1024){$('profileStatus').textContent='Image trop volumineuse : 512 Kio maximum.';return;}
  $('uploadAvatar').disabled=true;$('profileStatus').textContent='Envoi de l\'avatar…';
  try{
    await api('office-avatar',{action:'set',image:await fileBase64(file)});
    $('avatarFile').value='';$('profileStatus').textContent='Avatar enregistré.';
    await refreshState();redraw();
  }catch(e){handleError(e,'profileStatus');}finally{$('uploadAvatar').disabled=false;}
});
$('removeAvatar').addEventListener('click',async()=>{
  try{await api('office-avatar',{action:'remove',actor:'owner'});$('profileStatus').textContent='Avatar retiré, initiales affichées.';await refreshState();redraw();}
  catch(e){handleError(e,'profileStatus');}
});
$('editProfile').addEventListener('click',openProfile);$('editProfileTeam').addEventListener('click',openProfile);
$('closeProfile').addEventListener('click',()=>$('profileDialog').close());
$('profileForm').addEventListener('submit',async e=>{e.preventDefault();try{await api('office-profile',{bio:$('bio').value});$('profileDialog').close();await refreshState();}catch(err){handleError(err,'profileStatus');}});
document.addEventListener('visibilitychange',()=>{if(!document.hidden){refreshState();refreshMessages();}});
if(speechSynth&&typeof speechSynth.addEventListener==='function')speechSynth.addEventListener('voiceschanged',refreshAudioControls);
window.addEventListener('pagehide',()=>reader.stop());
refreshAudioControls();
start();
