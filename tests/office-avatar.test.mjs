// WLO.PROFILE.01 — grille QA P1–P3 sur le module pur lib/office-avatar.js.
// Fixtures 100 % synthétiques construites en code, aucune vraie photo.
import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {AVATAR_MAX_BYTES,decodeAvatarBase64,validateAvatar} from '../lib/office-avatar.js';

const bytes = (...parts) => Buffer.concat(parts.map(p => Buffer.isBuffer(p) ? p : Buffer.from(p)));
const text = s => Buffer.from(s, 'latin1');

// --- Fabriques synthétiques ----------------------------------------------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) { let c = 0xffffffff; for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
function pngChunk(type, data) {
  const head = Buffer.alloc(8); head.writeUInt32BE(data.length, 0); head.write(type, 4, 'latin1');
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(bytes(text(type), data)), 0);
  return bytes(head, data, crc);
}
function makePng(width = 16, height = 16, extraChunks = []) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2; // 8 bits, RGB
  const raw = Buffer.concat(Array.from({length: height}, () => bytes([0], Buffer.alloc(width * 3, 0x40))));
  return bytes(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), ...extraChunks,
    pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0)));
}
function jpegSegment(marker, data) {
  const head = Buffer.alloc(4); head[0] = 0xff; head[1] = marker; head.writeUInt16BE(data.length + 2, 2);
  return bytes(head, data);
}
function makeJpeg(width = 16, height = 16, extraSegments = []) {
  const sof = Buffer.alloc(15);
  sof[0] = 8; sof.writeUInt16BE(height, 1); sof.writeUInt16BE(width, 3); sof[5] = 3;
  sof.set([1, 0x11, 0, 2, 0x11, 1, 3, 0x11, 1], 6);
  const sos = Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
  return bytes(
    Buffer.from([0xff, 0xd8]),
    jpegSegment(0xe0, text('JFIF\0\x01\x01\0\0\x01\0\x01\0\0')),
    ...extraSegments,
    jpegSegment(0xdb, bytes([0], Buffer.alloc(64, 16))), // DQT
    jpegSegment(0xc0, sof),
    jpegSegment(0xc4, bytes([0x00], Buffer.alloc(16), [0x00])), // DHT minimal
    jpegSegment(0xda, sos),
    Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56]), // scan + bourrage + RST0
    Buffer.from([0xff, 0xd9]));
}
function webpChunk(type, data) {
  const head = Buffer.alloc(8); head.write(type, 0, 'latin1'); head.writeUInt32LE(data.length, 4);
  return bytes(head, data, data.length % 2 ? [0] : []);
}
function makeWebp(width = 16, height = 16, extraChunks = [], extended = false) {
  const vp8l = Buffer.alloc(5);
  vp8l[0] = 0x2f;
  vp8l.writeUInt32LE(((height - 1) << 14) | (width - 1), 1);
  const chunks = [];
  if (extended) {
    const vp8x = Buffer.alloc(10);
    vp8x[0] = 0x2c; // drapeaux ICC + EXIF + XMP posés
    vp8x.writeUIntLE(width - 1, 4, 3); vp8x.writeUIntLE(height - 1, 7, 3);
    chunks.push(webpChunk('VP8X', vp8x));
  }
  chunks.push(webpChunk('VP8L', bytes(vp8l, [0x10, 0x20, 0x30])), ...extraChunks);
  const body = bytes(text('WEBP'), ...chunks);
  const head = Buffer.alloc(8); head.write('RIFF', 0, 'latin1'); head.writeUInt32LE(body.length, 4);
  return bytes(head, body);
}
const EXIF_PAYLOAD = 'Exif\0\0GPS-POSITION-SYNTHETIQUE';
// Vrai JPEG progressif (SOF2, scans multiples séparés par des DHT),
// 32×24, généré hors ligne ; aucun contenu personnel.
const PROGRESSIVE_JPEG_B64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/wgARCAAYACADASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAAABf/aAAwDAQACEAMQAAABni9EAAA//8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABBQJP/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAwEBPwEf/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAgEBPwEf/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQAGPwJP/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABPyFP/9oADAMBAAIAAwAAABD7777/xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAEDAQE/EB//xAAUEQEAAAAAAAAAAAAAAAAAAAAg/9oACAECAQE/EB//xAAUEAEAAAAAAAAAAAAAAAAAAAAw/9oACAEBAAE/EE//2Q==';
function makePngWithIdat(idat, width = 16, height = 16) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; ihdr[9] = 2;
  return bytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0)));
}

// --- P1 : formats sur contenu réel ---------------------------------------
test('P1 : PNG, JPEG et WebP valides acceptés avec type exact', () => {
  assert.equal(validateAvatar(new Uint8Array(makePng())).contentType, 'image/png');
  assert.equal(validateAvatar(new Uint8Array(makeJpeg())).contentType, 'image/jpeg');
  assert.equal(validateAvatar(new Uint8Array(makeWebp())).contentType, 'image/webp');
  assert.equal(validateAvatar(new Uint8Array(makeWebp(32, 24, [], true))).width, 32);
});
test('P1 : SVG, HTML et autres contenus refusés, même déguisés', () => {
  for (const bad of [
    text('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    text('<!doctype html><html><body>x</body></html>'),
    text('GIF89a' + '\x10\x00\x10\x00'),
    Buffer.alloc(64),
    makePng().subarray(0, 20), // tronqué
    bytes(makePng(), text('<script>alert(1)</script>')), // polyglotte
    bytes(makeJpeg(), text('trailing')),
    makeWebp().subarray(0, makeWebp().length - 4)
  ]) assert.throws(() => validateAvatar(new Uint8Array(bad)), /refusé|invalide|tronquée|incomplète|corrompue/);
});

// --- P2 : taille et dimensions -------------------------------------------
test('P2 : taille et dimensions limitées côté serveur', () => {
  assert.throws(() => validateAvatar(new Uint8Array(AVATAR_MAX_BYTES + 1)), /volumineux/);
  assert.throws(() => validateAvatar(new Uint8Array(makePng(8, 16))), /Dimensions/);
  assert.throws(() => validateAvatar(new Uint8Array(makePng(1025, 16))), /Dimensions/);
  assert.throws(() => validateAvatar(new Uint8Array(makeJpeg(16, 2000))), /Dimensions/);
  assert.throws(() => validateAvatar(new Uint8Array(makeWebp(15, 15))), /Dimensions/);
  assert.equal(validateAvatar(new Uint8Array(makePng(1024, 1024))).width, 1024);
  assert.throws(() => decodeAvatarBase64('!!!pas-du-base64!!!'), /base64/);
  assert.throws(() => decodeAvatarBase64(Buffer.alloc(AVATAR_MAX_BYTES + 3).toString('base64')), /base64|volumineux/);
  assert.deepEqual(decodeAvatarBase64(makePng().toString('base64')), new Uint8Array(makePng()));
});

// --- P3 : métadonnées supprimées ------------------------------------------
test('P3 : EXIF et textes retirés du PNG, image toujours valide', () => {
  const dirty = makePng(16, 16, [
    pngChunk('eXIf', text(EXIF_PAYLOAD)),
    pngChunk('tEXt', text('GPS\0position synthétique')),
    pngChunk('iTXt', text('XML:com.adobe.xmp\0\0\0\0\0<x:xmpmeta/>')),
    pngChunk('zTXt', text('Comment\0\0' + 'x'.repeat(8)))
  ]);
  const clean = validateAvatar(new Uint8Array(dirty));
  const out = Buffer.from(clean.data);
  assert.ok(!out.includes('Exif') && !out.includes('GPS') && !out.includes('xmpmeta'));
  assert.ok(out.includes('IDAT') && out.includes('IEND'));
  assert.equal(validateAvatar(clean.data).contentType, 'image/png'); // revalidation
});
test('P3 : APP1 Exif/XMP et commentaires retirés du JPEG, scan intact', () => {
  const dirty = makeJpeg(16, 16, [
    jpegSegment(0xe1, text(EXIF_PAYLOAD)),
    jpegSegment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>')),
    jpegSegment(0xfe, text('commentaire synthétique'))
  ]);
  const clean = validateAvatar(new Uint8Array(dirty));
  const out = Buffer.from(clean.data);
  assert.ok(!out.includes('Exif') && !out.includes('GPS') && !out.includes('xmpmeta') && !out.includes('commentaire'));
  assert.equal(out[0], 0xff); assert.equal(out[1], 0xd8);
  assert.equal(out[out.length - 2], 0xff); assert.equal(out[out.length - 1], 0xd9);
  assert.equal(validateAvatar(clean.data).contentType, 'image/jpeg');
});
test('P3 : EXIF/XMP retirés du WebP, drapeaux VP8X nettoyés, RIFF recalculé', () => {
  const dirty = makeWebp(16, 16, [
    webpChunk('EXIF', text(EXIF_PAYLOAD)),
    webpChunk('XMP ', text('<x:xmpmeta/>'))
  ], true);
  const clean = validateAvatar(new Uint8Array(dirty));
  const out = Buffer.from(clean.data);
  assert.ok(!out.includes('EXIF') && !out.includes('GPS') && !out.includes('xmpmeta'));
  assert.equal(out.readUInt32LE(4), out.length - 8);
  assert.equal(out[20] & 0x2c, 0); // drapeaux ICC/EXIF/XMP du VP8X effacés
  assert.equal(validateAvatar(clean.data).contentType, 'image/webp');
});

// --- Correctif post-revue : JPEG progressif et PNG réellement décodable ---
test('P1 : un vrai JPEG progressif (scans multiples) est accepté et revalidable', () => {
  const progressive = Buffer.from(PROGRESSIVE_JPEG_B64, 'base64');
  const clean = validateAvatar(new Uint8Array(progressive));
  assert.equal(clean.contentType, 'image/jpeg');
  assert.equal(clean.width, 32);
  assert.equal(clean.height, 24);
  assert.equal(validateAvatar(clean.data).contentType, 'image/jpeg');
});

test('P1 : PNG dont IDAT ne se décode pas refusé, même avec CRC de chunk correct', () => {
  const rawOk = Buffer.concat(Array.from({length: 16}, () => bytes([0], Buffer.alloc(48, 0x40))));
  const zlibOk = deflateSync(rawOk);
  const badAdler = Buffer.from(zlibOk); badAdler[badAdler.length - 1] ^= 0xff;
  const badFilter = deflateSync(Buffer.concat(
    Array.from({length: 16}, () => bytes([5], Buffer.alloc(48, 0x40)))));
  for (const bad of [
    text('pas du zlib du tout, juste du bruit 1234567890'), // en-tête zlib absent
    zlibOk.subarray(0, 6), // flux tronqué
    deflateSync(Buffer.from([0, 1, 2, 3])), // décode, mais taille de pixels fausse
    deflateSync(Buffer.concat([rawOk, rawOk])), // trop de pixels
    badAdler, // Adler-32 faux
    badFilter, // octet de filtre de ligne invalide (> 4)
    bytes(zlibOk, text('trailing')) // données en trop dans le flux
  ]) assert.throws(() => validateAvatar(new Uint8Array(makePngWithIdat(bad))), /corrompue|invalide/);
  // Le même PNG avec le flux correct passe, y compris IDAT découpé en deux.
  assert.equal(validateAvatar(new Uint8Array(makePngWithIdat(zlibOk))).contentType, 'image/png');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(16, 0); ihdr.writeUInt32BE(16, 4); ihdr[8] = 8; ihdr[9] = 2;
  const split = bytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlibOk.subarray(0, 5)), pngChunk('IDAT', zlibOk.subarray(5)),
    pngChunk('IEND', Buffer.alloc(0)));
  assert.equal(validateAvatar(new Uint8Array(split)).contentType, 'image/png');
});

// --- Correctif perf post-revue Best (seq 158) : fixture maximale --------
// PNG RGBA 16 bits 1024×1024 valide : flux brut 8 389 632 octets pour un
// fichier de ~8 Kio. L'ancien décodeur (Array JS poussé octet par octet)
// coûtait ~325 Mio RSS pic ; la sortie préallouée doit rester bornée.
test('P2/perf : PNG maximal 1024×1024 RGBA 16 bits accepté sans explosion mémoire', () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1024, 0); ihdr.writeUInt32BE(1024, 4);
  ihdr[8] = 16; ihdr[9] = 6; // 16 bits, RGBA
  const png = bytes(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(Buffer.alloc(1024 * (1 + 1024 * 8)))),
    pngChunk('IEND', Buffer.alloc(0)));
  assert.ok(png.length <= AVATAR_MAX_BYTES);
  const rssBefore = process.memoryUsage().rss;
  const started = performance.now();
  const clean = validateAvatar(new Uint8Array(png));
  const elapsedMs = performance.now() - started;
  const rssDeltaMiB = (process.memoryUsage().rss - rssBefore) / 1048576;
  assert.equal(clean.contentType, 'image/png');
  assert.equal(clean.width, 1024);
  assert.equal(clean.height, 1024);
  // Bornes larges anti-régression (ancien code : ~+280 Mio, ~600 ms en local).
  assert.ok(rssDeltaMiB < 128, `delta RSS ${rssDeltaMiB.toFixed(1)} Mio`);
  assert.ok(elapsedMs < 5000, `validation ${elapsedMs.toFixed(0)} ms`);
});
