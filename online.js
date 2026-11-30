// WarLike Chat en ligne : canaux, messages directs, présence, non-lus, réunions, contacts et notifications.
const $ = id => document.getElementById(id);
const el = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};
const button = (label, onclick, className) => {
  const b = el('button', label, className);
  b.type = 'button';
  b.onclick = onclick;
  return b;
};
const notice = text => { $('feedback').textContent = text; };
const STATUS = {available: 'Disponible', busy: 'Occupé', away: 'Absent', meeting: 'En réunion', dnd: 'Ne pas déranger', in_call: 'En appel', offline: 'Hors ligne'};

/* ---------- Session ---------- */

let currentUser = null, connected = false, epoch = 0;
const resetHooks = [];   // chaque module y range son propre nettoyage de session

function clearSession() {
  epoch++;
  connected = false;
  currentUser = null;
  for (const hook of resetHooks) hook();
  $('who').textContent = '';
  $('accountRole').textContent = '';
  $('accountMenu').open = false;
  $('accountMenu').hidden = true;
  $('auth').hidden = false;
  $('chat').hidden = true;
}

async function api(path, options = {}) {
  const r = await fetch('/api/' + path, {credentials: 'same-origin', cache: 'no-store', ...options});
  let data;
  try { data = await r.json(); } catch { throw Error('Le service est indisponible.'); }
  if (!r.ok) {
    if (r.status === 401 && path !== 'login') clearSession();
    throw Error(data.error || 'Erreur réseau');
  }
  return data;
}
const post = (path, data) => api(path, {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(data)});

async function session() {
  try {
    const {user} = await api('me');
    if (!user || currentUser?.id !== user.id) clearSession();
    currentUser = user;
    connected = !!user;
    $('auth').hidden = connected;
    $('chat').hidden = !connected;
    $('accountMenu').hidden = !connected;
    if (!user) { notice('Connecte-toi avec ton compte WarLike.'); return; }
    $('who').textContent = user.username;
    $('channelPanel').hidden = user.role !== 'owner';
    notice('Compte authentifié. Chargement des salons…');
    try {
      await loadRooms();
      await members();
      await refresh(true);
      notice('');
    } catch (e) {
      notice('Compte connecté, messagerie indisponible : ' + e.message);
    }
    void loadAvailability();
    void checkCalls();
    void countMeetings();
    await restoreChatPush();
  } catch (e) {
    clearSession();
    notice(e.message);
  }
}

$('login').onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget, f = new FormData(form), submit = form.querySelector('button');
  submit.disabled = true;
  try {
    await post('login', {username: f.get('username'), password: f.get('password')});
    form.reset();
    await session();
  } catch (err) {
    notice(err.message);
  } finally {
    submit.disabled = false;
  }
};

/* ---------- Non-lus (mémorisés par compte, dans ce navigateur) ---------- */

let rooms = [], readMap = null;
const readKey = () => 'warlike-chat-read:' + currentUser.id;
function loadRead() {
  try {
    const stored = JSON.parse(localStorage.getItem(readKey()) || 'null');
    return stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : null;
  } catch { return null; }
}
function saveRead() {
  try { localStorage.setItem(readKey(), JSON.stringify(readMap)); } catch {}
}
const isUnread = r => !!r.last_at && r.last_at > (readMap?.[r.id] || 0);
function markRead(room, at) {
  if (!readMap || !at || at <= (readMap[room] || 0)) return false;
  readMap[room] = at;
  saveRead();
  return true;
}
function updateTitle() {
  const count = rooms.filter(isUnread).length;
  document.title = (count ? '(' + count + ') ' : '') + 'WarLike Chat';
}

/* ---------- Canaux et messages directs ---------- */

let memberList = [];
const isDirect = id => id.startsWith('dm-');
const currentRoom = () => rooms.find(r => r.id === $('room').value);

function selectRoom(id) {
  $('room').value = id;
  $('room').dispatchEvent(new Event('change', {bubbles: true}));
}

function renderRooms() {
  const select = $('room'), active = currentRoom();
  const entry = r => {
    const unread = r.id !== select.value && isUnread(r) || r.id === select.value && document.hidden && isUnread(r);
    const b = button(null, () => selectRoom(r.id), unread ? 'unread' : '');
    b.setAttribute('aria-current', String(r.id === select.value));
    if (isDirect(r.id)) {
      const status = memberList.find(m => m.id === r.peer)?.status || 'offline';
      const dot = el('span', null, 'presence ' + status);
      dot.title = STATUS[status] || '';
      b.append(dot);
    }
    b.append(el('span', (isDirect(r.id) ? '' : '# ') + r.name, 'label'));
    if (unread) {
      const dot = el('span', null, 'unread-dot');
      dot.title = 'Nouveaux messages';
      b.append(dot, el('span', ' (nouveaux messages)', 'sr-only'));
    }
    return b;
  };
  $('roomList').replaceChildren(...rooms.filter(r => !isDirect(r.id)).map(entry));
  $('directList').replaceChildren(...rooms.filter(r => isDirect(r.id)).map(entry));

  $('activeRoom').textContent = active ? (isDirect(active.id) ? active.name : '# ' + active.name) : 'Conversation';
  const peer = active && isDirect(active.id) ? memberList.find(m => m.id === active.peer) : null;
  $('activeStatus').textContent = active ? (isDirect(active.id) ? (peer ? STATUS[peer.status] || '' : 'Conversation privée') : active.description || '') : '';
  for (const [id, kind] of [['audioCall', 'audio'], ['videoCall', 'video']]) {
    $(id).hidden = !active?.peer;
    if (active?.peer) $(id).href = '/calls.html?peer=' + encodeURIComponent(active.peer) + '&kind=' + kind;
    else $(id).removeAttribute('href');
  }
  updateTitle();
}

async function loadRooms(selected = $('room').value) {
  const generation = epoch;
  const data = await api('rooms');
  if (generation !== epoch || !connected) return;
  // Onglet en arrière-plan : signaler une conversation (autre que celle ouverte) qui vient de recevoir un message.
  if (readMap && document.hidden) {
    const fresh = data.rooms.find(r => r.id !== selected && isUnread(r) && r.last_at > (rooms.find(x => x.id === r.id)?.last_at || 0));
    if (fresh) notifyHidden('Nouveau message dans ' + roomLabel(fresh));
  }
  rooms = data.rooms;
  if (!readMap) {
    // Première visite sur ce navigateur : tout l'existant est considéré comme lu.
    readMap = loadRead();
    if (!readMap) { readMap = Object.fromEntries(rooms.map(r => [r.id, r.last_at || 0])); saveRead(); }
  }
  $('room').replaceChildren(...rooms.map(r => new Option((isDirect(r.id) ? 'Privé · ' : '# ') + r.name, r.id)));
  if (rooms.some(r => r.id === selected)) $('room').value = selected;
  renderRooms();
}

$('room').onchange = () => {
  clearSearch();
  renderRooms();
  if (loading) pendingReset = true; else void refresh(true);
};

async function members() {
  if (!connected) return;
  try {
    const generation = epoch;
    const data = await api('members');
    if (!connected || generation !== epoch) return;
    memberList = data.members;
    $('members').replaceChildren(...memberList.map(m => {
      const b = button(null, async () => {
        try {
          const {room} = await post('direct', {member: m.id});
          await loadRooms(room);
          clearSearch();
          if (loading) pendingReset = true; else await refresh(true);
          $('message').focus();
        } catch (e) { notice(e.message); }
      });
      b.title = 'Ouvrir une conversation privée avec ' + m.username;
      b.dataset.name = m.username.toLocaleLowerCase();
      b.append(
        el('span', null, 'presence ' + (m.status || (m.online ? 'available' : 'offline'))),
        el('span', m.username, 'label'),
        el('small', STATUS[m.status] || (m.online ? 'En ligne' : 'Hors ligne')),
      );
      return b;
    }));
    filterMembers();
    const before = $('room').value;
    await loadRooms();
    if (before !== $('room').value) { if (loading) pendingReset = true; else await refresh(true); }
  } catch (e) {
    notice(e.message);
  }
}
setInterval(members, 15000);

/** Filtre de la liste des membres : masque sans reconstruire, pour ne pas perdre le focus. */
function filterMembers() {
  const query = $('memberFilter').value.trim().toLocaleLowerCase();
  for (const b of $('members').children) b.hidden = !!query && !b.dataset.name.includes(query);
}
$('memberFilter').addEventListener('input', filterMembers);

/* ---------- Fil de messages ---------- */

let cursor = 0, cursorId = '', oldest = null, loading = false, pendingReset = false;
let feedGeneration = 0, removalCheck = 0, pollCount = 0, stickNext = false, olderBusy = false;
const rows = new Map();   // id du message → élément affiché

function when(at) {
  const d = new Date(at), today = new Date().toDateString() === d.toDateString();
  return today ? d.toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'}) : d.toLocaleString('fr-FR', {dateStyle: 'short', timeStyle: 'short'});
}
const nearBottom = () => { const f = $('feed'); return f.scrollHeight - f.scrollTop - f.clientHeight < 80; };

/** Corps du message, avec les mentions @Nom des membres connus mises en évidence. */
function messageBody(text) {
  const p = el('p');
  const names = [currentUser?.username, ...memberList.map(m => m.username)].filter(Boolean)
    .map(n => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).sort((a, b) => b.length - a.length);
  let mentionsMe = false, last = 0;
  if (names.length) {
    for (const match of text.matchAll(new RegExp('@(' + names.join('|') + ')(?![\\p{L}\\p{N}_])', 'giu'))) {
      p.append(text.slice(last, match.index), el('span', match[0], 'mention'));
      last = match.index + match[0].length;
      if (match[1].toLocaleLowerCase() === currentUser.username.toLocaleLowerCase()) mentionsMe = true;
    }
  }
  p.append(text.slice(last));
  return {p, mentionsMe};
}

function messageRow(m, room) {
  const row = el('article'), head = el('b');
  row.dataset.at = m.created_at;
  const own = m.user_id === currentUser?.id;
  let p = null;
  /** (Ré)affiche le texte : à la création, après sa propre modification, ou quand un autre membre a modifié son message. */
  row.applyEdit = (text, editedAt) => {
    m.text = text;
    if (editedAt) m.edited_at = editedAt;
    const body = messageBody(text);
    if (p?.isConnected) p.replaceWith(body.p);
    p = body.p;
    row.classList.toggle('mentions-me', body.mentionsMe && !own);
    head.textContent = m.username + ' · ' + when(m.created_at) + (m.edited_at ? ' · modifié' : '');
    head.title = new Date(m.created_at).toLocaleString('fr-FR') + (m.edited_at ? ' — modifié le ' + new Date(m.edited_at).toLocaleString('fr-FR') : '');
  };
  row.applyEdit(m.text, m.edited_at);
  row.classList.toggle('own', own);
  const reactions = el('div', null, 'reactions');
  row.append(head, p, reactions);
  row.append(button('Répondre', () => {
    const quote = m.text.replace(/\s+/g, ' ').slice(0, 180);
    $('message').value = '↪ ' + m.username + ' : « ' + quote + ' »\n' + $('message').value;
    $('message').focus();
  }));
  const picker = el('span', null, 'picker');
  picker.hidden = true;
  for (const emoji of REACTIONS) {
    const choice = button(emoji, () => { picker.hidden = true; void toggleReaction(m.id, emoji); });
    choice.setAttribute('aria-label', 'Réagir avec ' + emoji);
    picker.append(choice);
  }
  row.append(button('Réagir', () => { picker.hidden = !picker.hidden; }, 'react'), picker);
  const remove = (label, path, question) => button(label, async () => {
    if (!confirm(question)) return;
    try {
      await post(path, {id: m.id});
      row.remove();
      rows.delete(m.id);
      syncDays();
      notice('Message retiré.');
    } catch (e) { notice(e.message); }
  }, 'delete');
  if (own) row.append(button('Modifier', () => {
    if (!p.isConnected) return;   // édition déjà ouverte
    const editor = el('form', null, 'editor'), area = el('textarea');
    const close = () => editor.replaceWith(p);
    area.value = m.text;
    area.maxLength = 2000;
    area.rows = 2;
    area.required = true;
    area.setAttribute('aria-label', 'Modifier le message');
    area.onkeydown = e => {
      if (e.key === 'Escape') close();
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); editor.requestSubmit(); }
    };
    editor.onsubmit = async e => {
      e.preventDefault();
      const text = area.value.trim();
      if (!text || text === m.text) { close(); return; }
      try {
        const {edited_at} = await post('edit', {id: m.id, text});
        row.applyEdit(text, edited_at);
        close();
      } catch (err) { notice(err.message); }
    };
    editor.append(area, el('button', 'Enregistrer', 'primary'), button('Annuler', close));
    p.replaceWith(editor);
    area.focus();
  }, 'edit'));
  if (own) row.append(remove('Supprimer', 'retract', 'Supprimer ce message pour tout le monde ?'));
  else if (currentUser?.role === 'owner' && !isDirect(room)) row.append(remove('Retirer', 'moderate', 'Retirer ce message du salon ?'));
  return row;
}

/* Réactions : chargées à l'ouverture puis rafraîchies avec la vérification des messages retirés. */
const REACTIONS = ['👍', '❤️', '😂', '🎉', '👀', '✅'];
let reactionsReady = false;
async function loadReactions() {
  if (!connected || !oldest || document.body.classList.contains('no-reactions')) return;
  const generation = feedGeneration;
  try {
    const {reactions} = await api('reactions?room=' + encodeURIComponent($('room').value) + '&after=' + oldest.created_at);
    reactionsReady = true;
    if (generation !== feedGeneration) return;
    const byMessage = new Map();
    for (const r of reactions) byMessage.set(r.message_id, [...(byMessage.get(r.message_id) || []), r]);
    for (const [id, row] of rows) {
      const bar = row.querySelector('.reactions'), list = byMessage.get(id) || [];
      const signature = list.map(r => r.emoji + r.count + r.mine).join('|');
      if (bar.dataset.signature === signature) continue;
      bar.dataset.signature = signature;
      bar.replaceChildren(...list.map(r => {
        const chip = button(r.emoji + ' ' + r.count, () => toggleReaction(id, r.emoji));
        chip.setAttribute('aria-pressed', String(r.mine));
        chip.title = r.mine ? 'Retirer ma réaction' : 'Réagir aussi';
        return chip;
      }));
    }
  } catch {
    // Service de réactions absent (migration non appliquée) : on retire simplement la fonction de l'interface.
    if (!reactionsReady) document.body.classList.add('no-reactions');
  }
}
async function toggleReaction(id, emoji) {
  try {
    await post('react', {id, emoji});
    await loadReactions();
  } catch (e) { notice(e.message); }
}

/* Repères de dates : « Aujourd'hui », « Hier », puis la date complète. */
function dayLabel(at) {
  const d = new Date(Number(at)), now = new Date(), same = (a, b) => a.toDateString() === b.toDateString();
  if (same(d, now)) return 'Aujourd’hui';
  if (same(d, new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) return 'Hier';
  return d.toLocaleDateString('fr-FR', {weekday: 'long', day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? {year: 'numeric'} : {})});
}
/**
 * Place un séparateur avant le premier message de chaque journée.
 * Ne modifie que ce qui doit l'être : la position de lecture ne bouge pas quand des messages arrivent.
 */
function syncDays() {
  const feed = $('feed');
  let previousDay = null;
  for (const row of feed.querySelectorAll('article')) {
    const day = new Date(Number(row.dataset.at)).toDateString(), label = dayLabel(row.dataset.at);
    const before = row.previousElementSibling, separator = before?.classList.contains('day') ? before : null;
    if (day === previousDay) separator?.remove();
    else if (!separator) {
      const added = el('div', label, 'day');
      added.setAttribute('role', 'separator');
      row.before(added);
    } else if (separator.textContent !== label) separator.textContent = label;
    previousDay = day;
  }
  for (const separator of feed.querySelectorAll('.day')) if (separator.nextElementSibling?.tagName !== 'ARTICLE') separator.remove();
}

function resetFeed() {
  feedGeneration++;
  cursor = 0;
  cursorId = '';
  oldest = null;
  removalCheck = 0;
  pollCount = 0;
  rows.clear();
  $('feed').replaceChildren();
  $('loadOlder').hidden = true;
}

async function refresh(reset = false) {
  if (!connected || loading) return;
  loading = true;
  const generation = epoch;
  try {
    if (reset) resetFeed();
    const room = $('room').value;
    if (!room) return;
    const opening = !cursor && !cursorId;
    // Les messages retirés par la modération sont vérifiés un passage sur cinq (toutes les 15 s environ).
    const checkRemoved = !opening && removalCheck && ++pollCount % 5 === 0;
    const data = await api('messages?room=' + encodeURIComponent(room) + '&after=' + cursor + '&afterId=' + encodeURIComponent(cursorId) + (checkRemoved ? '&since=' + removalCheck : ''));
    if (generation !== epoch || !connected || room !== $('room').value) return;
    renderTyping(data.typing);
    const feed = $('feed'), stick = opening || stickNext || nearBottom();
    let added = 0, fromOthers = 0, mentioned = false;
    for (const m of data.messages) {
      if (rows.has(m.id)) continue;
      const row = messageRow(m, room);
      rows.set(m.id, row);
      feed.append(row);
      cursor = m.created_at;
      cursorId = m.id;
      oldest ??= m;
      added++;
      if (m.user_id !== currentUser?.id) fromOthers = m.created_at;
      if (row.classList.contains('mentions-me')) mentioned = true;
    }
    if (added) syncDays();
    if (fromOthers && !opening) notifyHidden((mentioned ? 'Vous avez été mentionné dans ' : 'Nouveau message dans ') + roomLabel(currentRoom()));
    if (opening) {
      $('loadOlder').hidden = !data.more;
      removalCheck = data.now || Date.now();
    }
    if (checkRemoved) {
      for (const id of data.removed || []) { rows.get(id)?.remove(); rows.delete(id); }
      for (const change of data.edited || []) rows.get(change.id)?.applyEdit(change.text, change.edited_at);
      if (data.removed?.length) syncDays();
      removalCheck = data.now || removalCheck;
    }
    if (opening || checkRemoved) void loadReactions();
    // On ne ramène en bas que si l'utilisateur y était déjà : il peut relire l'historique tranquillement.
    if (added && stick) { feed.scrollTop = feed.scrollHeight; stickNext = false; }
    const entry = currentRoom();
    if (entry && fromOthers > (entry.last_at || 0)) entry.last_at = fromOthers;
    if (!document.hidden ? markRead(room, Math.max(cursor, entry?.last_at || 0)) : fromOthers) renderRooms();
  } catch (e) {
    notice(e.message);
  } finally {
    loading = false;
    if (pendingReset) { pendingReset = false; void refresh(true); }
  }
}

$('loadOlder').onclick = async () => {
  if (!oldest || olderBusy || !connected) return;
  olderBusy = true;
  const generation = feedGeneration, room = $('room').value, feed = $('feed');
  try {
    const data = await api('messages?room=' + encodeURIComponent(room) + '&before=' + oldest.created_at + '&beforeId=' + encodeURIComponent(oldest.id));
    if (generation !== feedGeneration || !connected) return;
    const height = feed.scrollHeight, older = [];
    for (const m of data.messages) {
      if (rows.has(m.id)) continue;
      const row = messageRow(m, room);
      rows.set(m.id, row);
      older.push(row);
    }
    feed.prepend(...older);
    syncDays();
    if (data.messages.length) oldest = data.messages[0];
    $('loadOlder').hidden = !data.more;
    feed.scrollTop += feed.scrollHeight - height;   // la lecture reste à la même place
    void loadReactions();
  } catch (e) {
    notice(e.message);
  } finally {
    olderBusy = false;
  }
};

$('sendForm').onsubmit = async e => {
  e.preventDefault();
  const submit = e.currentTarget.querySelector('button'), text = $('message').value;
  if (!text.trim()) return;
  submit.disabled = true;
  try {
    await post('messages', {room: $('room').value, text});
    $('message').value = '';
    notice('');
    stickNext = true;
    await refresh();
  } catch (err) {
    notice(err.message);
  } finally {
    submit.disabled = false;
  }
};
$('message').addEventListener('keydown', e => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('sendForm').requestSubmit(); }
});

// Onglet visible : toutes les 3 s. Onglet en arrière-plan : toutes les 15 s, pour le compteur du titre.
let lastRefresh = 0;
setInterval(() => {
  if (document.hidden && Date.now() - lastRefresh < 15000) return;
  lastRefresh = Date.now();
  void refresh();
}, 3000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !connected) return;
  markRead($('room').value, Math.max(cursor, currentRoom()?.last_at || 0));
  renderRooms();
  void refresh();
});

resetHooks.push(() => {
  resetFeed();
  pendingReset = false;
  stickNext = false;
  rooms = [];
  memberList = [];
  readMap = null;
  $('members').replaceChildren();
  $('memberFilter').value = '';
  $('room').replaceChildren();
  $('message').value = '';
  renderRooms();
});

/* ---------- Création de canal (propriétaire) ---------- */

$('channelCreate').onsubmit = async ev => {
  ev.preventDefault();
  const e = epoch, form = ev.currentTarget, f = new FormData(form);
  try {
    const {room} = await post('room-create', {name: f.get('name'), description: f.get('description')});
    if (e !== epoch) return;
    form.reset();
    $('channelStatus').textContent = '';
    $('channelPanel').open = false;
    await loadRooms(room);
    clearSearch();
    if (loading) pendingReset = true; else await refresh(true);
  } catch (err) {
    if (e === epoch) $('channelStatus').textContent = err.message;
  }
};
resetHooks.push(() => {
  $('channelCreate').reset();
  $('channelStatus').textContent = '';
  $('channelPanel').open = false;
  $('channelPanel').hidden = true;
});

/* ---------- Notifications locales (onglet en arrière-plan) ---------- */

// Affichées seulement si l'utilisateur a déjà autorisé les notifications ; jamais le texte du message.
function notifyHidden(body) {
  if (!document.hidden || !('Notification' in window) || Notification.permission !== 'granted') return;
  const options = {body, tag: 'warlike-chat-message'};
  Promise.resolve(navigator.serviceWorker?.getRegistration('/'))
    .then(reg => reg ? reg.showNotification('WarLike Chat', options) : new Notification('WarLike Chat', options))
    .catch(() => {});
}
const roomLabel = r => r ? (isDirect(r.id) ? r.name : '# ' + r.name) : 'une conversation';

/* ---------- Recherche ---------- */

function clearSearch() {
  $('searchResults').replaceChildren();
  $('searchResults').hidden = true;
  $('searchInput').value = '';
}
$('searchForm').onsubmit = async e => {
  e.preventDefault();
  const generation = epoch, room = $('room').value, results = $('searchResults');
  try {
    const {messages} = await api('search?room=' + encodeURIComponent(room) + '&q=' + encodeURIComponent($('searchInput').value));
    if (generation !== epoch || !connected || room !== $('room').value) return;
    results.replaceChildren(button('Fermer les résultats', clearSearch));
    results.hidden = false;
    for (const m of messages) results.append(el('p', m.username + ' · ' + when(m.created_at) + ' : ' + m.text));
    if (!messages.length) results.append(el('p', 'Aucun résultat.'));
  } catch (err) {
    notice(err.message);
  }
};
resetHooks.push(clearSearch);

/* ---------- Indicateur de saisie ---------- */

function renderTyping(names) {
  const list = Array.isArray(names) ? names : [];
  $('typing').textContent = !list.length ? ''
    : list.length === 1 ? list[0] + ' est en train d’écrire…'
    : list.length === 2 ? list.join(' et ') + ' sont en train d’écrire…'
    : 'Plusieurs personnes sont en train d’écrire…';
}
let typingSent = 0, typingOff = false;
// Pendant la saisie, un signal toutes les 3 s au plus. Si le service n'existe pas (migration absente), on n'insiste pas.
$('message').addEventListener('input', () => {
  if (!connected || typingOff || !$('message').value.trim() || Date.now() - typingSent < 3000) return;
  typingSent = Date.now();
  fetch('/api/typing', {method: 'POST', credentials: 'same-origin', headers: {'content-type': 'application/json'}, body: JSON.stringify({room: $('room').value})})
    .then(r => { if (r.status === 503) typingOff = true; })
    .catch(() => {});
});
$('sendForm').addEventListener('submit', () => { typingSent = 0; });
$('room').addEventListener('change', () => { typingSent = 0; renderTyping([]); });
resetHooks.push(() => { typingSent = 0; typingOff = false; renderTyping([]); });

/* ---------- Statut de disponibilité ---------- */

async function loadAvailability() {
  const generation = epoch;
  try {
    const {status} = await api('availability');
    if (generation === epoch && connected) $('availability').value = status;
  } catch {}
}
$('availability').onchange = async () => {
  try {
    await post('availability', {status: $('availability').value});
  } catch (e) {
    notice(e.message);
    void loadAvailability();
  }
};
resetHooks.push(() => { $('availability').value = 'available'; });

/* ---------- Alerte d'appel entrant ---------- */

let callBusy = false;
async function checkCalls() {
  if (!connected || callBusy) return;
  callBusy = true;
  const generation = epoch;
  try {
    const {calls} = await api('calls');
    if (generation !== epoch || !connected) return;
    const incoming = calls.find(c => c.callee === currentUser.id && c.state === 'ringing' && Date.now() - c.updated < 120000);
    $('callAlert').hidden = !incoming;
    if (incoming) {
      const caller = memberList.find(m => m.id === incoming.caller)?.username || 'Un collaborateur';
      $('callAlertText').textContent = 'Appel ' + (incoming.kind === 'video' ? 'vidéo' : 'audio') + ' entrant · ' + caller;
    }
  } catch {
    // L'alerte est un confort : une erreur passagère ne doit pas perturber la messagerie.
  } finally {
    callBusy = false;
  }
}
setInterval(checkCalls, 5000);
resetHooks.push(() => { $('callAlert').hidden = true; });

/* ---------- Réunions ---------- */

async function loadMeetings() {
  const e = epoch;
  if (!connected) return;
  try {
    const [d, m] = await Promise.all([api('meetings'), api('members')]);
    if (e !== epoch || !connected) return;
    showOpenMeetings(d.meetings);
    $('meetingList').replaceChildren(...d.meetings.map(x => {
      const card = el('article');
      card.append(el('h3', x.title), el('p', x.closed_at ? 'Terminée' : 'Salle ouverte — audio et vidéo, quatre participants au plus'));
      if (!x.closed_at) {
        const join = el('a', 'Rejoindre', 'call-link');
        join.href = '/meeting.html?id=' + encodeURIComponent(x.id);
        // Le lien ne donne accès qu'aux personnes invitées : il sert à retrouver la salle, pas à contourner l'invitation.
        const copy = button('Copier le lien', async () => {
          try {
            await navigator.clipboard.writeText(new URL(join.href, location.href).href);
            if (e === epoch) $('meetingStatus').textContent = 'Lien copié. Seuls les invités peuvent entrer.';
          } catch {
            if (e === epoch) $('meetingStatus').textContent = 'Copie impossible : ' + new URL(join.href, location.href).href;
          }
        });
        card.append(join, copy);
      }
      if (!x.closed_at && x.host_id === currentUser.id) {
        const select = el('select');
        select.setAttribute('aria-label', 'Membre à inviter');
        for (const peer of m.members) select.append(new Option(peer.username, peer.id));
        const invite = button('Inviter', async () => {
          if (e !== epoch) return;
          try {
            await post('meeting-invite', {id: x.id, user_id: select.value});
            if (e === epoch) $('meetingStatus').textContent = 'Invitation enregistrée.';
          } catch (err) {
            if (e === epoch) $('meetingStatus').textContent = err.message;
          }
        });
        invite.disabled = !select.options.length;
        card.append(select, invite, button('Clôturer', async () => {
          if (e !== epoch || !confirm('Clôturer cette salle ?')) return;
          try {
            await post('meeting-close', {id: x.id});
            if (e === epoch) await loadMeetings();
          } catch (err) {
            if (e === epoch) $('meetingStatus').textContent = err.message;
          }
        }));
      }
      return card;
    }));
  } catch (err) {
    if (e === epoch) $('meetingStatus').textContent = err.message;
  }
}
/** Le titre du panneau annonce les réunions ouvertes, sans avoir à le déplier. */
function showOpenMeetings(meetings) {
  const open = Array.isArray(meetings) ? meetings.filter(x => !x.closed_at).length : 0;
  $('meetingPanel').querySelector('summary').textContent = 'Réunions' + (open ? ' (' + open + (open > 1 ? ' ouvertes)' : ' ouverte)') : '');
}
// Vérifié à la connexion puis chaque minute : une invitation reçue pendant la session devient visible.
async function countMeetings() {
  if (!connected || document.hidden) return;
  const e = epoch;
  try {
    const {meetings} = await api('meetings');
    if (e === epoch && connected) showOpenMeetings(meetings);
  } catch {}
}
setInterval(countMeetings, 60000);
$('meetingRefresh').onclick = loadMeetings;
$('meetingPanel').addEventListener('toggle', () => { if ($('meetingPanel').open) void loadMeetings(); });
$('meetingCreate').onsubmit = async ev => {
  ev.preventDefault();
  const e = epoch, form = ev.currentTarget;
  try {
    await post('meeting-create', {title: new FormData(form).get('title')});
    if (e === epoch) { form.reset(); await loadMeetings(); }
  } catch (err) {
    if (e === epoch) $('meetingStatus').textContent = err.message;
  }
};
resetHooks.push(() => {
  $('meetingList').replaceChildren();
  $('meetingCreate').reset();
  $('meetingStatus').textContent = '';
  $('meetingPanel').open = false;
  showOpenMeetings([]);
});

/* ---------- Compte et enregistrements ---------- */

function showRecordings(open) {
  $('recordingsPanel').hidden = !open;
  $('conversationWorkspace').hidden = open;
  $('accountMenu').open = false;
  if (open) $('closeRecordings').focus();
}
$('accountMenu').addEventListener('toggle', () => {
  if ($('accountMenu').open && currentUser) $('accountRole').textContent = currentUser.role === 'owner' ? 'Administrateur' : 'Membre';
});
$('openRecordings').onclick = () => { if (connected) showRecordings(true); };
$('closeRecordings').onclick = () => { showRecordings(false); $('accountMenu').querySelector('summary').focus(); };
resetHooks.push(() => showRecordings(false));

/* ---------- Contacts synchronisés WarLike ---------- */

let sharedGeneration = 0, sharedList = [];
function renderShared() {
  const e = sharedGeneration, query = $('sharedSearch').value.trim().toLocaleLowerCase();
  const guarded = fn => async () => {
    if (e !== sharedGeneration) return;
    try {
      if (await fn() === false) return;
      if (e === sharedGeneration) await loadSharedContacts();
    } catch (err) {
      if (e === sharedGeneration) $('sharedContactStatus').textContent = err.message;
    }
  };
  $('sharedContactList').replaceChildren(...sharedList
    .filter(c => (c.name + ' ' + c.number).toLocaleLowerCase().includes(query))
    .sort((a, b) => Number(!!b.favorite) - Number(!!a.favorite) || a.name.localeCompare(b.name, 'fr'))
    .map(c => {
      const li = el('li', (c.favorite ? '★ ' : '') + c.name + ' · ' + c.number + (c.blocked ? ' (bloqué) ' : ' '));
      li.append(
        button('Supprimer', guarded(() => confirm('Supprimer ce contact partagé ?') ? post('contact-delete', {number: c.number}) : false)),
        button(c.favorite ? 'Retirer des favoris' : 'Favori', guarded(() => post('contact-flags', {number: c.number, favorite: !c.favorite, blocked: !!c.blocked}))),
        button(c.blocked ? 'Débloquer' : 'Bloquer', guarded(() => confirm((c.blocked ? 'Débloquer' : 'Bloquer') + ' ce contact ?') ? post('contact-flags', {number: c.number, favorite: !!c.favorite, blocked: !c.blocked}) : false)),
      );
      return li;
    }));
}
async function loadSharedContacts() {
  const e = ++sharedGeneration;
  if (!connected) return;
  try {
    const d = await api('contacts');
    if (e !== sharedGeneration || !connected) return;
    sharedList = d.contacts;
    renderShared();
    $('sharedContactStatus').textContent = sharedList.length + ' contacts';
  } catch (err) {
    if (e === sharedGeneration) $('sharedContactStatus').textContent = err.message;
  }
}
$('sharedContactRefresh').onclick = loadSharedContacts;
$('sharedContacts').addEventListener('toggle', () => { if ($('sharedContacts').open) void loadSharedContacts(); });
$('sharedSearch').addEventListener('input', renderShared);
$('sharedContactForm').onsubmit = async ev => {
  ev.preventDefault();
  if (!connected) return;
  const e = sharedGeneration, form = ev.currentTarget;
  try {
    await post('contact-save', Object.fromEntries(new FormData(form)));
    if (e === sharedGeneration) { form.reset(); await loadSharedContacts(); }
  } catch (err) {
    if (e === sharedGeneration) $('sharedContactStatus').textContent = err.message;
  }
};
setInterval(() => {
  if (connected && $('sharedContacts').open && !document.hidden && !$('sharedContacts').contains(document.activeElement)) void loadSharedContacts();
}, 15000);
resetHooks.push(() => {
  sharedGeneration++;
  sharedList = [];
  $('sharedContactList').replaceChildren();
  $('sharedContactForm').reset();
  $('sharedSearch').value = '';
  $('sharedContactStatus').textContent = '';
  $('sharedContacts').open = false;
});

/* ---------- Notifications Web Push ---------- */

let pushBusy = false, pushRenew = null;
const pushOwnerKey = 'warlike-chat-push-owner';
function pushOwner() { try { return localStorage.getItem(pushOwnerKey); } catch { return null; } }
function setPushOwner(id) { try { if (id) localStorage.setItem(pushOwnerKey, id); else localStorage.removeItem(pushOwnerKey); } catch {} }
function stopPushRenew() { clearInterval(pushRenew); pushRenew = null; }

async function registerChatPush(sub, e) {
  if (!connected || e !== epoch) throw Error('Session modifiée');
  await post('push-subscribe', {app: 'chat', subscription: sub.toJSON()});
  if (!connected || e !== epoch) { await sub.unsubscribe(); throw Error('Session modifiée'); }
}
function schedulePushRenew(sub, e) {
  stopPushRenew();
  pushRenew = setInterval(() => {
    if (!connected || e !== epoch) return;
    registerChatPush(sub, e).catch(err => {
      stopPushRenew();
      if (e === epoch) $('pushStatus').textContent = 'Renouvellement impossible : ' + err.message;
    });
  }, 20 * 60 * 1000);
}
async function revokeChatPush(remote = false) {
  stopPushRenew();
  let failure;
  if (remote) try { await post('push-revoke-session', {app: 'chat'}); } catch (err) { failure = err; }
  if (!('serviceWorker' in navigator)) { if (failure) throw failure; return; }
  const reg = await navigator.serviceWorker.getRegistration('/');
  const sub = await reg?.pushManager.getSubscription();
  if (sub) await sub.unsubscribe();
  setPushOwner(null);
  if (reg) for (const n of await reg.getNotifications()) n.close();
  if (failure) throw failure;
}
async function restoreChatPush() {
  if (pushBusy || !connected || !('serviceWorker' in navigator) || !('PushManager' in window)) return;
  const e = epoch;
  pushBusy = true;
  try {
    const reg = await navigator.serviceWorker.getRegistration('/');
    const sub = await reg?.pushManager.getSubscription();
    if (!connected || e !== epoch) return;
    if (!sub) { setPushOwner(null); return; }
    if (pushOwner() !== currentUser.id || Notification.permission !== 'granted') { await revokeChatPush(); return; }
    await registerChatPush(sub, e);
    $('pushToggle').textContent = 'Désactiver les notifications';
    $('pushStatus').textContent = 'Abonnement restauré. Livraison serveur à confirmer.';
    schedulePushRenew(sub, e);
  } catch (err) {
    if (e === epoch) $('pushStatus').textContent = err.message;
  } finally {
    pushBusy = false;
  }
}
$('pushToggle').onclick = async () => {
  if (pushBusy || !connected) return;
  pushBusy = true;
  const e = epoch, toggle = $('pushToggle');
  toggle.disabled = true;
  try {
    if (!('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) throw Error('Web Push indisponible');
    const old = await navigator.serviceWorker.getRegistration('/');
    const existing = await old?.pushManager.getSubscription();
    if (existing) {
      await revokeChatPush(true);
      toggle.textContent = 'Activer les notifications';
      $('pushStatus').textContent = 'Notifications désactivées sur cet appareil.';
      return;
    }
    if (await Notification.requestPermission() !== 'granted') throw Error('Permission non accordée');
    const cfg = await api('push-config');
    if (!cfg.available || !cfg.publicKey) throw Error('Serveur Push non configuré');
    const reg = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if (!connected || e !== epoch) return;
    const key = Uint8Array.from(atob(cfg.publicKey.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    const sub = await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: key});
    try { await registerChatPush(sub, e); } catch (err) { await sub.unsubscribe(); throw err; }
    setPushOwner(currentUser.id);
    toggle.textContent = 'Désactiver les notifications';
    $('pushStatus').textContent = 'Abonnement enregistré. Livraison serveur à confirmer.';
    schedulePushRenew(sub, e);
  } catch (err) {
    if (e === epoch) $('pushStatus').textContent = err.message;
  } finally {
    pushBusy = false;
    toggle.disabled = false;
  }
};
resetHooks.push(() => {
  stopPushRenew();
  $('pushToggle').textContent = 'Activer les notifications';
  $('pushStatus').textContent = '';
});

// La déconnexion retire d'abord l'abonnement Push de cet appareil ; le serveur révoque le sien avec la session.
$('logout').onclick = async () => {
  if (pushBusy) return;
  pushBusy = true;
  const out = $('logout');
  out.disabled = true;
  $('pushToggle').disabled = true;
  try {
    try {
      await revokeChatPush();
    } finally {
      try {
        await post('logout', {});
        clearSession();
        notice('Déconnecté.');
      } catch (e) {
        notice('Déconnexion non confirmée : ' + e.message);
      }
    }
  } catch (err) {
    notice('Désactivation Push impossible : ' + err.message);
  } finally {
    pushBusy = false;
    out.disabled = false;
    $('pushToggle').disabled = false;
  }
};

/* ---------- Démarrage ---------- */

$('loginSubmit').disabled = false;
void session();
