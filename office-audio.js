// WLO.AUDIO.01 — lecture vocale locale des messages du bureau.
//
// Règle de confidentialité (grille QA A1/A2) : seules les voix dont
// `localService === true` sont utilisées. Une voix distante enverrait le
// texte du message à un service extérieur ; sans voix française locale,
// la lecture est indisponible, jamais remplacée par une voix distante.
//
// Ce module est pur et testable : `speechSynthesis` et
// `SpeechSynthesisUtterance` sont injectés. Il ne parle jamais de lui-même :
// seule une action explicite de l'utilisateur appelle `speak()` (A5).
// Aucun envoi réseau, aucun stockage.

export const MAX_SEGMENT_LENGTH = 180;

const FRENCH_LANG = /^fr(?:[-_]|$)/i;

// Choisit une voix française strictement locale, ou null.
// Préférence : fr-FR, puis fr générique, puis les autres variantes fr ;
// à variante égale, la voix par défaut du navigateur d'abord.
export function selectLocalFrenchVoice(voices) {
  if (!Array.isArray(voices)) return null;
  const local = voices.filter(
    voice => voice && voice.localService === true && FRENCH_LANG.test(voice.lang || ''),
  );
  if (!local.length) return null;
  const rank = voice => {
    const lang = String(voice.lang || '').toLowerCase().replace('_', '-');
    if (lang === 'fr-fr') return 0;
    if (lang === 'fr') return 1;
    return 2;
  };
  return [...local].sort((a, b) => rank(a) - rank(b) || Number(b.default === true) - Number(a.default === true))[0];
}

// État de disponibilité pour l'interface : {available, voice, reason}.
// reason vaut 'unsupported' (pas de synthèse vocale) ou
// 'no-local-french-voice' (A2 : pas de repli distant), sinon null.
export function audioAvailability(synthesis, Utterance) {
  if (!synthesis || typeof synthesis.getVoices !== 'function' || typeof Utterance !== 'function') {
    return { available: false, voice: null, reason: 'unsupported' };
  }
  let voices = [];
  try { voices = synthesis.getVoices() || []; } catch { voices = []; }
  const voice = selectLocalFrenchVoice(voices);
  if (!voice) return { available: false, voice: null, reason: 'no-local-french-voice' };
  return { available: true, voice, reason: null };
}

// Découpe un texte en segments courts enchaînés (A6 : un message de
// 4 000 caractères lu en entier, là où un seul utterance géant est
// tronqué ou abandonné par plusieurs navigateurs).
// Invariant : segments.join('') === texte d'origine, sans perte ni ajout.
// Les frontières de phrases sont préférées, puis les mots ; un mot plus
// long que la limite est coupé net pour ne jamais dépasser la limite.
export function chunkText(text, maxLength = MAX_SEGMENT_LENGTH) {
  const source = String(text ?? '');
  const limit = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : MAX_SEGMENT_LENGTH;
  if (!source) return [];
  const chunks = [];
  let rest = source;
  while (rest.length > limit) {
    const window = rest.slice(0, limit);
    let cut = 0;
    // Dernière fin de phrase dans la fenêtre, si elle n'est pas trop tôt.
    for (const match of window.matchAll(/[.!?…]+["»”’)]*(?:\s+|$)/g)) {
      const end = match.index + match[0].length;
      if (end <= limit) cut = end;
    }
    if (cut < limit / 2) {
      // Sinon, dernier blanc (espace, saut de ligne, tabulation).
      const blank = Math.max(window.lastIndexOf(' '), window.lastIndexOf('\n'), window.lastIndexOf('\t'));
      cut = blank >= 0 ? blank + 1 : limit;
    }
    if (cut <= 0) cut = limit;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) chunks.push(rest);
  return chunks;
}

// Lecteur à états : 'idle' | 'playing' | 'paused'.
// Un jeton de génération invalide les callbacks des lectures remplacées
// ou arrêtées (A3 : une nouvelle lecture coupe la précédente, et son
// onend/onerror tardif ne relance rien).
export function createLocalSpeechReader({ synthesis = null, Utterance = null, onStateChange = null, onError = null } = {}) {
  let state = 'idle';
  let currentId = null;
  let generation = 0;

  const notify = () => { if (onStateChange) onStateChange({ state, currentId }); };
  const availability = () => audioAvailability(synthesis, Utterance);

  // Annule la file ET réinitialise l'état de pause : `cancel()` seul ne
  // remet pas `synthesis.paused` à false (Chrome), donc une lecture qui
  // remplace une lecture en pause resterait muette, en file derrière une
  // pause fantôme. `resume()` après `cancel()` lève cette pause sans rien
  // prononcer, la file étant vide.
  function resetSynthesis() {
    if (!synthesis) return;
    try { synthesis.cancel(); } catch { /* arrêt au mieux */ }
    try { synthesis.resume(); } catch { /* pas de pause à lever */ }
  }

  function finish(gen) {
    if (gen !== generation) return;
    state = 'idle';
    currentId = null;
    notify();
  }

  function fail(gen, error) {
    if (gen !== generation) return;
    generation++; // invalide tout callback encore en vol
    state = 'idle';
    currentId = null;
    resetSynthesis();
    notify();
    if (onError) onError(error);
  }

  function speakSegment(gen, segments, index, voice) {
    if (gen !== generation) return;
    if (index >= segments.length) { finish(gen); return; }
    let utterance;
    try {
      utterance = new Utterance(segments[index]);
    } catch (error) {
      fail(gen, error);
      return;
    }
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onend = () => speakSegment(gen, segments, index + 1, voice);
    utterance.onerror = event => fail(gen, event);
    try {
      synthesis.speak(utterance);
    } catch (error) {
      fail(gen, error);
    }
  }

  return {
    get state() { return state; },
    get currentId() { return currentId; },
    availability,

    // Démarre la lecture de `text` sous l'identifiant `id` (le seq du
    // message). Coupe toute lecture en cours. Retourne false sans rien
    // prononcer si aucune voix française locale n'est disponible (A2).
    speak(id, text) {
      const { available, voice, reason } = availability();
      if (!available) {
        if (onError) onError({ reason });
        return false;
      }
      const segments = chunkText(text);
      if (!segments.length) return false;
      const gen = ++generation;
      resetSynthesis(); // coupe l'ancienne lecture et lève une pause éventuelle
      state = 'playing';
      currentId = id;
      notify();
      speakSegment(gen, segments, 0, voice);
      return true;
    },

    pause() {
      if (state !== 'playing' || !synthesis) return false;
      try { synthesis.pause(); } catch { return false; }
      state = 'paused';
      notify();
      return true;
    },

    resume() {
      if (state !== 'paused' || !synthesis) return false;
      try { synthesis.resume(); } catch { return false; }
      state = 'playing';
      notify();
      return true;
    },

    // Arrêt immédiat et définitif (A4 : changement de salon, fermeture,
    // déconnexion). Sans effet si rien ne joue.
    stop() {
      generation++;
      const wasActive = state !== 'idle';
      state = 'idle';
      currentId = null;
      resetSynthesis();
      if (wasActive) notify();
    },
  };
}
