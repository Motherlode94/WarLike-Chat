// WLO.AUDIO.01 — lecture vocale locale du bureau.
// Grille QA : A1 voix locales uniquement, A2 pas de repli distant,
// A3 lecture/pause/arrêt, A4 arrêt au changement de contexte (câblage
// vérifié statiquement dans office.js), A5 aucune lecture automatique,
// A6 message de 4 000 caractères lu en entier par segments enchaînés.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_SEGMENT_LENGTH,
  audioAvailability,
  chunkText,
  createLocalSpeechReader,
  selectLocalFrenchVoice,
} from '../office-audio.js';

const remoteFrench = { name: 'Voix distante', lang: 'fr-FR', localService: false, default: true };
const localFrench = { name: 'Voix locale', lang: 'fr-FR', localService: true, default: false };
const localEnglish = { name: 'Local voice', lang: 'en-US', localService: true, default: false };

class FakeUtterance {
  constructor(text) { this.text = text; this.voice = null; this.lang = ''; this.onend = null; this.onerror = null; }
}

function fakeSynthesis(voices) {
  return {
    voices,
    spoken: [],
    calls: [],
    // Modèle Chrome : cancel() vide la file mais ne lève PAS la pause ;
    // seul resume() remet paused à false.
    paused: false,
    getVoices() { return this.voices; },
    speak(utterance) { this.calls.push('speak'); this.spoken.push(utterance); },
    pause() { this.calls.push('pause'); this.paused = true; },
    resume() { this.calls.push('resume'); this.paused = false; },
    cancel() { this.calls.push('cancel'); },
  };
}

function readerWith(voices, extra = {}) {
  const synthesis = fakeSynthesis(voices);
  const errors = [];
  const states = [];
  const reader = createLocalSpeechReader({
    synthesis,
    Utterance: FakeUtterance,
    onError: error => errors.push(error),
    onStateChange: snapshot => states.push(snapshot.state),
    ...extra,
  });
  return { synthesis, reader, errors, states };
}

test('A1 : seules les voix locales françaises sont choisies', () => {
  assert.equal(selectLocalFrenchVoice([remoteFrench, localEnglish]), null);
  assert.equal(selectLocalFrenchVoice([remoteFrench, localFrench]), localFrench);
  assert.equal(selectLocalFrenchVoice([{ lang: 'fr-CA', localService: true }, localFrench]), localFrench);
  assert.equal(selectLocalFrenchVoice([{ lang: 'fr', localService: true }]).lang, 'fr');
  assert.equal(selectLocalFrenchVoice([{ lang: 'fr-FR' }]), null, 'localService absent = jamais choisi');
  assert.equal(selectLocalFrenchVoice(null), null);
  assert.equal(selectLocalFrenchVoice([]), null);
});

test('A1 : la voix distante n’est jamais prononcée, même listée en premier', () => {
  const { synthesis, reader } = readerWith([remoteFrench, localFrench]);
  assert.equal(reader.speak('1', 'Bonjour à toute l’équipe.'), true);
  assert.equal(synthesis.spoken.length, 1);
  assert.equal(synthesis.spoken[0].voice, localFrench);
  assert.equal(synthesis.spoken[0].lang, 'fr-FR');
});

test('A2 : sans voix française locale, lecture indisponible et aucun repli distant', () => {
  const { synthesis, reader, errors } = readerWith([remoteFrench, localEnglish]);
  assert.deepEqual(audioAvailability(synthesis, FakeUtterance).reason, 'no-local-french-voice');
  assert.equal(reader.availability().available, false);
  assert.equal(reader.speak('1', 'Message qui ne doit pas partir à l’extérieur.'), false);
  assert.equal(synthesis.spoken.length, 0);
  assert.equal(reader.state, 'idle');
  assert.equal(errors.at(-1).reason, 'no-local-french-voice');
});

test('A2 : sans synthèse vocale, indisponible proprement', () => {
  assert.equal(audioAvailability(null, FakeUtterance).reason, 'unsupported');
  assert.equal(audioAvailability(fakeSynthesis([localFrench]), null).reason, 'unsupported');
  const reader = createLocalSpeechReader({});
  assert.equal(reader.speak('1', 'Bonjour.'), false);
  reader.stop(); // ne doit pas lever
});

test('A5 : rien ne parle sans geste explicite', () => {
  const { synthesis, reader } = readerWith([localFrench]);
  assert.equal(reader.state, 'idle');
  assert.deepEqual(synthesis.calls, []);
  assert.equal(synthesis.spoken.length, 0);
});

test('A3 : lecture, pause, reprise, arrêt', () => {
  const { synthesis, reader } = readerWith([localFrench]);
  assert.equal(reader.pause(), false, 'pause sans lecture : sans effet');
  assert.equal(reader.speak('42', 'Premier segment. Deuxième segment.'), true);
  assert.equal(reader.state, 'playing');
  assert.equal(reader.currentId, '42');
  assert.equal(reader.pause(), true);
  assert.equal(reader.state, 'paused');
  assert.equal(reader.resume(), true);
  assert.equal(reader.state, 'playing');
  reader.stop();
  assert.equal(reader.state, 'idle');
  assert.equal(reader.currentId, null);
  assert.ok(synthesis.calls.includes('pause'));
  assert.ok(synthesis.calls.includes('resume'));
  assert.ok(synthesis.calls.includes('cancel'));
});

test('A3 : une nouvelle lecture coupe la précédente, ses callbacks tardifs sont ignorés', () => {
  const { synthesis, reader } = readerWith([localFrench]);
  reader.speak('1', 'Ancien message assez long pour tenir en un segment.');
  const first = synthesis.spoken[0];
  reader.speak('2', 'Nouveau message.');
  assert.equal(reader.currentId, '2');
  assert.equal(reader.state, 'playing');
  const spokenBefore = synthesis.spoken.length;
  first.onend(); // fin tardive de l’ancienne lecture : ne relance rien
  first.onerror({ error: 'interrupted' }); // idem pour l’erreur d’annulation
  assert.equal(synthesis.spoken.length, spokenBefore);
  assert.equal(reader.state, 'playing');
  assert.equal(reader.currentId, '2');
  synthesis.spoken.at(-1).onend();
  assert.equal(reader.state, 'idle');
  assert.equal(reader.currentId, null);
});

test('A3 : remplacer une lecture en pause lève la pause fantôme (cancel + resume)', () => {
  const { synthesis, reader } = readerWith([localFrench]);
  reader.speak('1', 'Premier message.');
  assert.equal(reader.pause(), true);
  assert.equal(synthesis.paused, true);
  // Nouvelle lecture : sans reset, elle resterait en file derrière la
  // pause (cancel seul ne remet pas paused à false).
  assert.equal(reader.speak('2', 'Message de remplacement.'), true);
  assert.equal(synthesis.paused, false, 'la pause est levée avant la nouvelle lecture');
  assert.equal(reader.state, 'playing');
  assert.equal(reader.currentId, '2');
  const calls = synthesis.calls;
  assert.ok(calls.lastIndexOf('cancel') < calls.lastIndexOf('resume'), 'cancel puis resume');
  assert.ok(calls.lastIndexOf('resume') < calls.lastIndexOf('speak'), 'resume avant speak');
  // Même exigence après un arrêt en pause, puis une nouvelle lecture.
  assert.equal(reader.pause(), true);
  reader.stop();
  assert.equal(synthesis.paused, false, 'stop() lève aussi la pause');
  assert.equal(reader.speak('3', 'Après arrêt.'), true);
  assert.equal(synthesis.paused, false);
});

test('A3 : une erreur de synthèse arrête proprement et prévient', () => {
  const { synthesis, reader, errors } = readerWith([localFrench]);
  reader.speak('7', 'Message qui va échouer.');
  synthesis.spoken[0].onerror({ error: 'synthesis-failed' });
  assert.equal(reader.state, 'idle');
  assert.equal(reader.currentId, null);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].error, 'synthesis-failed');
});

test('A4 : stop() coupe la lecture en cours et invalide la suite des segments', () => {
  const { synthesis, reader } = readerWith([localFrench]);
  const long = 'Une phrase de remplissage pour le test. '.repeat(20);
  reader.speak('9', long);
  assert.equal(reader.state, 'playing');
  const current = synthesis.spoken.at(-1);
  reader.stop();
  assert.equal(reader.state, 'idle');
  const spokenBefore = synthesis.spoken.length;
  current.onend(); // le segment suivant ne doit pas partir après l’arrêt
  assert.equal(synthesis.spoken.length, spokenBefore);
});

test('A4 : office.js arrête la lecture au changement de salon, à la déconnexion et à la fermeture', () => {
  const js = readFileSync(new URL('../office.js', import.meta.url), 'utf8');
  assert.match(js, /function gate\([^)]*\)\{\s*stopReading\(\)/, 'gate() (déconnexion/erreur auth) arrête la lecture');
  assert.match(js, /async function selectRoom\(id\)\{[^}]*stopReading\(\)/, 'selectRoom() arrête la lecture');
  assert.match(js, /\$\('logout'\)\.addEventListener\('click',async \(\)=>\{stopReading\(\)/, 'logout arrête la lecture');
  assert.match(js, /addEventListener\('pagehide',\(\)=>reader\.stop\(\)\)/, 'pagehide (fermeture) arrête la lecture');
});

test('A6 : découpage sans perte, frontières de phrases et de mots', () => {
  assert.deepEqual(chunkText(''), []);
  assert.deepEqual(chunkText('Court.'), ['Court.']);
  const text = 'Première phrase du message. Deuxième phrase, un peu plus longue que la première !\nTroisième ligne sans point final';
  const chunks = chunkText(text, 60);
  assert.equal(chunks.join(''), text);
  assert.ok(chunks.every(chunk => chunk.length <= 60));
  const longWord = 'x'.repeat(500);
  const wordChunks = chunkText(longWord);
  assert.equal(wordChunks.join(''), longWord);
  assert.ok(wordChunks.every(chunk => chunk.length <= MAX_SEGMENT_LENGTH));
});

test('A6 : un message de 4 000 caractères est lu en entier, dans l’ordre', () => {
  const sentence = 'Le bureau avance, les vérifications restent au vert et personne ne fusionne sans autorisation. ';
  let text = '';
  while (text.length < 4000) text += sentence;
  text = text.slice(0, 4000);
  assert.equal(text.length, 4000);

  const chunks = chunkText(text);
  assert.ok(chunks.length > 10, 'plusieurs segments, pas un utterance géant');
  assert.ok(chunks.every(chunk => chunk.length <= MAX_SEGMENT_LENGTH));
  assert.equal(chunks.join(''), text, 'reconstitution exacte');

  const { synthesis, reader } = readerWith([localFrench]);
  assert.equal(reader.speak('4000', text), true);
  let guard = 0;
  while (reader.state === 'playing' && guard++ < 1000) {
    synthesis.spoken.at(-1).onend();
  }
  assert.equal(reader.state, 'idle');
  assert.equal(synthesis.spoken.map(utterance => utterance.text).join(''), text, 'tout le message a été prononcé');
  assert.ok(synthesis.spoken.every(utterance => utterance.voice === localFrench));
});
