// Salle de réunion WarLike Chat : maillage WebRTC, chaque participant est relié directement aux autres.
// Le serveur ne voit passer aucun média ; il tient la présence et relaie les offres et réponses (voir /api/meeting-*).
import {mediaErrorMessage} from './media-errors.js';

const $ = id => document.getElementById(id);
const meetingId = new URLSearchParams(location.search).get('id') || '';
const state = text => { $('meetingState').textContent = text; };

let me = null, stream = null, joined = false, timer = null, polling = false, failures = 0;
let iceServers = [{urls: 'stun:stun.l.google.com:19302'}], screenTrack = null;
const peers = new Map();   // id du participant → {id, name, pc, tile, video, label, retryAt, offeredAt}

async function api(path, body) {
  const r = await fetch('/api/' + path, {
    credentials: 'same-origin', cache: 'no-store',
    ...(body ? {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)} : {}),
  });
  let data;
  try { data = await r.json(); } catch { data = null; }
  if (!r.ok || !data) {
    const err = Error(data?.error || 'Service indisponible');
    err.status = r.status;
    throw err;
  }
  return data;
}

/* ---------- Vignettes ---------- */

function makeTile(name, self = false) {
  const tile = document.createElement('div'), video = document.createElement('video'), label = document.createElement('span');
  tile.className = 'tile' + (self ? ' self' : '');
  video.autoplay = true;
  video.playsInline = true;
  video.muted = self;   // jamais son propre micro dans ses haut-parleurs
  label.className = 'label';
  label.textContent = name;
  tile.append(video, label);
  $('tiles').append(tile);
  return {tile, video, label};
}
function headcount() {
  const total = peers.size + 1;
  $('headcount').textContent = total + (total > 1 ? ' participants' : ' participant');
  state(peers.size ? 'Réunion en cours.' : 'Tu es seul pour le moment : la réunion commence dès qu’un autre participant rejoint.');
}
function describe(peer) {
  const status = peer.pc?.connectionState;
  peer.label.textContent = peer.name + (status === 'connected' ? '' : ' · connexion…');
}

/* ---------- Connexions entre participants ---------- */

/** Le son et l'image envoyés : la caméra, ou l'écran quand il est partagé. */
function outgoingTracks() {
  return stream.getTracks().map(track => track.kind === 'video' && screenTrack ? screenTrack : track);
}

function connect(peer) {
  peer.pc?.close();
  const pc = new RTCPeerConnection({iceServers});
  peer.pc = pc;
  peer.offeredAt = 0;
  for (const track of outgoingTracks()) pc.addTrack(track, stream);
  const remote = new MediaStream();
  pc.ontrack = event => {
    if (peer.pc !== pc) return;
    remote.addTrack(event.track);
    peer.video.srcObject = remote;
    peer.video.play().catch(() => {});
  };
  pc.onconnectionstatechange = () => {
    if (peer.pc !== pc) return;
    describe(peer);
    if (pc.connectionState === 'failed') drop(peer, 3000);
    // Une coupure qui dure : on repart d'une connexion neuve plutôt que d'attendre indéfiniment.
    if (pc.connectionState === 'disconnected') setTimeout(() => { if (peer.pc === pc && pc.connectionState === 'disconnected') drop(peer, 0); }, 8000);
  };
  describe(peer);
  return pc;
}

/** Abandonne la connexion avec un participant ; celui des deux qui a le plus petit identifiant la relancera. */
function drop(peer, delay) {
  peer.pc?.close();
  peer.pc = null;
  peer.retryAt = Date.now() + delay;
  describe(peer);
}

async function gather(pc, description) {
  await pc.setLocalDescription(description);
  if (pc.iceGatheringState !== 'complete') await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => { pc.removeEventListener('icegatheringstatechange', check); reject(Error('Collecte ICE expirée')); }, 12000);
    function check() {
      if (pc.iceGatheringState !== 'complete') return;
      clearTimeout(timeout);
      pc.removeEventListener('icegatheringstatechange', check);
      resolve();
    }
    pc.addEventListener('icegatheringstatechange', check);
    check();
  });
  return pc.localDescription.sdp;
}

async function offer(peer) {
  const pc = connect(peer);
  peer.offeredAt = Date.now();
  try {
    const sdp = await gather(pc, await pc.createOffer());
    if (peer.pc !== pc || !joined) return;
    await api('meeting-signal', {id: meetingId, to: peer.id, kind: 'offer', sdp});
  } catch {
    if (peer.pc === pc) drop(peer, 4000);
  }
}

async function onSignal(signal) {
  const peer = peers.get(signal.from);
  if (!peer) return;
  if (signal.kind === 'hello') {
    // Le participant vient d'arriver (ou de revenir) : si c'est à moi d'appeler, je repars de zéro avec lui.
    if (me.id < peer.id) drop(peer, 0);
  } else if (signal.kind === 'offer') {
    const pc = connect(peer);
    try {
      await pc.setRemoteDescription({type: 'offer', sdp: signal.sdp});
      const sdp = await gather(pc, await pc.createAnswer());
      if (peer.pc !== pc || !joined) return;
      await api('meeting-signal', {id: meetingId, to: peer.id, kind: 'answer', sdp});
    } catch {
      if (peer.pc === pc) drop(peer, 4000);
    }
  } else if (signal.kind === 'answer' && peer.pc?.signalingState === 'have-local-offer') {
    const pc = peer.pc;
    try { await pc.setRemoteDescription({type: 'answer', sdp: signal.sdp}); }
    catch { if (peer.pc === pc) drop(peer, 3000); }
  }
}

/** Met la salle en accord avec ce que le serveur vient de répondre : présents, signaux, connexions à (re)lancer. */
async function apply(data) {
  const present = new Set(data.peers.map(p => p.id));
  for (const p of data.peers) {
    if (!peers.has(p.id)) peers.set(p.id, {id: p.id, name: p.username, pc: null, retryAt: 0, offeredAt: 0, ...makeTile(p.username)});
  }
  for (const [id, peer] of peers) {
    if (present.has(id)) continue;
    peer.pc?.close();
    peer.tile.remove();
    peers.delete(id);
  }
  for (const signal of data.signals) await onSignal(signal);
  if (!joined) return;
  const now = Date.now();
  for (const peer of peers.values()) {
    // Une offre restée sans réponse est abandonnée, puis relancée.
    if (peer.pc?.signalingState === 'have-local-offer' && peer.offeredAt && now - peer.offeredAt > 20000) drop(peer, 0);
    if (!peer.pc && me.id < peer.id && now >= peer.retryAt) void offer(peer);
  }
  headcount();
}

async function poll() {
  if (polling || !joined) return;
  polling = true;
  try {
    await apply(await api('meeting-poll', {id: meetingId}));
    failures = 0;
  } catch (err) {
    if (err.status === 401) { end('Session expirée.'); $('signedOut').hidden = false; $('room').hidden = true; }
    else if (err.status === 403) {
      // Présence expirée (ordinateur en veille, réseau coupé) : on reprend sa place si elle est encore libre.
      try { await api('meeting-join', {id: meetingId}); }
      catch (again) { end(again.message); }
    } else if (++failures >= 8) end('Connexion au service perdue : réunion quittée.');
  } finally {
    polling = false;
  }
}

/* ---------- Entrer et sortir ---------- */

async function localMedia() {
  if (!navigator.mediaDevices?.getUserMedia) throw Error('Micro et caméra indisponibles dans ce navigateur.');
  try { return await navigator.mediaDevices.getUserMedia({audio: true, video: true}); }
  catch {
    // Pas de caméra, ou caméra refusée : on participe au moins avec la voix.
    try { return await navigator.mediaDevices.getUserMedia({audio: true}); }
    catch (err) { throw Error(mediaErrorMessage(err)); }
  }
}

function end(message) {
  joined = false;
  clearInterval(timer);
  timer = null;
  if (screenTrack) { screenTrack.onended = null; screenTrack.stop(); screenTrack = null; }
  for (const peer of peers.values()) peer.pc?.close();
  peers.clear();
  stream?.getTracks().forEach(track => track.stop());
  stream = null;
  $('tiles').replaceChildren();
  $('tiles').hidden = $('controls').hidden = true;
  $('join').hidden = $('lobbyHint').hidden = false;
  $('join').disabled = false;
  document.title = 'Réunion — WarLike Chat';
  state(message);
}

$('join').onclick = async () => {
  $('join').disabled = true;
  state('Accès au micro et à la caméra…');
  try {
    stream = await localMedia();
    const info = await api('meeting-join', {id: meetingId});
    $('meetingTitle').textContent = info.title;
    document.title = info.title + ' — Réunion WarLike Chat';
    try {
      const ice = await api('ice', {});
      if (Array.isArray(ice.iceServers) && ice.iceServers.length) iceServers = ice.iceServers;
    } catch {}   // relais TURN absents : STUN public
    joined = true;
    failures = 0;
    $('join').hidden = $('lobbyHint').hidden = true;
    $('tiles').hidden = $('controls').hidden = false;
    const self = makeTile('Moi', true);
    self.video.srcObject = stream;
    if (!stream.getVideoTracks().length) self.label.textContent = 'Moi · sans caméra';
    controls();
    const first = await api('meeting-poll', {id: meetingId});
    // On prévient ceux qui doivent nous appeler : utile surtout quand on revient après un rechargement.
    for (const p of first.peers) if (p.id < me.id) api('meeting-signal', {id: meetingId, to: p.id, kind: 'hello'}).catch(() => {});
    await apply(first);
    timer = setInterval(poll, 2000);
  } catch (err) {
    end(err.message);
  }
};

function leave() {
  if (!joined) return;
  // keepalive : la demande part même si la page se ferme.
  fetch('/api/meeting-leave', {method: 'POST', credentials: 'same-origin', keepalive: true, headers: {'content-type': 'application/json'}, body: JSON.stringify({id: meetingId})}).catch(() => {});
  end('Tu as quitté la réunion.');
}
$('leave').onclick = leave;
window.addEventListener('pagehide', leave);

/* ---------- Micro, caméra, partage d'écran ---------- */

function controls() {
  const mic = stream?.getAudioTracks()[0], camera = stream?.getVideoTracks()[0];
  $('muteMic').disabled = !mic;
  $('muteMic').textContent = !mic || mic.enabled ? 'Couper le micro' : 'Activer le micro';
  $('toggleCamera').disabled = !camera;
  $('toggleCamera').textContent = !camera ? 'Pas de caméra' : camera.enabled ? 'Couper la caméra' : 'Activer la caméra';
  $('shareScreen').disabled = !camera || !navigator.mediaDevices?.getDisplayMedia;
  $('shareScreen').textContent = screenTrack ? 'Arrêter le partage' : 'Partager l’écran';
}
$('muteMic').onclick = () => { const t = stream?.getAudioTracks()[0]; if (t) t.enabled = !t.enabled; controls(); };
$('toggleCamera').onclick = () => { const t = stream?.getVideoTracks()[0]; if (t) t.enabled = !t.enabled; controls(); };

/** Remplace, chez tous les participants, l'image envoyée (caméra ↔ écran) sans renégocier les connexions. */
async function sendVideo(from, to) {
  for (const peer of peers.values()) {
    const sender = peer.pc?.getSenders().find(s => s.track === from);
    if (sender) await sender.replaceTrack(to).catch(() => {});
  }
}
async function stopShare() {
  const shared = screenTrack, camera = stream?.getVideoTracks()[0];
  if (!shared) return;
  screenTrack = null;
  shared.onended = null;
  shared.stop();
  if (camera) await sendVideo(shared, camera);
  const self = $('tiles').querySelector('.tile.self');
  if (self && stream) { self.classList.remove('sharing'); self.querySelector('video').srcObject = stream; }
  controls();
}
$('shareScreen').onclick = async () => {
  if (screenTrack) { await stopShare(); return; }
  const camera = stream?.getVideoTracks()[0];
  if (!camera || !joined) return;
  try {
    const display = await navigator.mediaDevices.getDisplayMedia({video: true});
    const shared = display.getVideoTracks()[0];
    if (!joined) { shared.stop(); return; }
    screenTrack = shared;
    shared.onended = () => { void stopShare(); };
    await sendVideo(camera, shared);
    const self = $('tiles').querySelector('.tile.self');
    self.classList.add('sharing');
    self.querySelector('video').srcObject = display;
    controls();
  } catch (err) {
    state(err.name === 'NotAllowedError' ? 'Partage d’écran annulé.' : err.message);
  }
};

/* ---------- Démarrage ---------- */

try {
  const {user} = await api('me');
  if (!user) throw Error('Connecte-toi dans WarLike Chat.');
  me = user;
  $('account').textContent = user.username;
  $('room').hidden = false;
  // Le titre et l'état de la salle viennent de Networks, comme la liste des réunions du chat.
  const {meetings} = await api('meetings');
  const meeting = Array.isArray(meetings) ? meetings.find(m => m.id === meetingId) : null;
  if (!meeting || meeting.closed_at) {
    $('join').hidden = $('lobbyHint').hidden = true;
    state(meeting ? 'Cette réunion est terminée.' : 'Réunion introuvable, ou tu n’y es pas invité.');
  } else {
    $('meetingTitle').textContent = meeting.title;
  }
} catch (err) {
  if (me) state(err.message);
  else { $('account').textContent = err.message; $('signedOut').hidden = false; }
}
