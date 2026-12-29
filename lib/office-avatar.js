// WLO.PROFILE.01 — validation stricte des avatars du AI Office.
// PNG, JPEG et WebP uniquement, contrôlés sur le contenu réel (magic bytes),
// jamais sur un type déclaré par le client. SVG et HTML sont refusés.
// Les métadonnées (EXIF dont la position, XMP, commentaires, textes) sont
// retirées avant stockage. Aucune dépendance, aucune ressource externe.
export const AVATAR_MAX_BYTES = 512 * 1024;
export const AVATAR_MIN_DIMENSION = 16;
export const AVATAR_MAX_DIMENSION = 1024;
// Corps JSON maximal accepté pour un envoi d'avatar : base64 de 512 Kio
// (699 052 caractères) plus l'enveloppe JSON, borné explicitement.
export const AVATAR_MAX_BODY = 720 * 1024;
export const AVATAR_MAX_BASE64 = Math.ceil(AVATAR_MAX_BYTES / 3) * 4;

const fail = message => { throw new Error(message); };
const u16be = (b, o) => (b[o] << 8) | b[o + 1];
const u32be = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
const u24le = (b, o) => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
const u32le = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const ascii = (b, o, n) => String.fromCharCode(...b.subarray(o, o + n));

function checkDimensions(width, height) {
  if (!Number.isInteger(width) || !Number.isInteger(height)
    || width < AVATAR_MIN_DIMENSION || height < AVATAR_MIN_DIMENSION
    || width > AVATAR_MAX_DIMENSION || height > AVATAR_MAX_DIMENSION) {
    fail(`Dimensions d'avatar refusées (${AVATAR_MIN_DIMENSION} à ${AVATAR_MAX_DIMENSION} px par côté).`);
  }
}

// --- PNG -----------------------------------------------------------------
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
// Chunks texte/métadonnées retirés : EXIF (position), textes libres.
const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();
function crc32(bytes) {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function validatePng(bytes) {
  let offset = 8, width = 0, height = 0, seenIdat = false, seenIend = false;
  const kept = [bytes.subarray(0, 8)];
  while (offset < bytes.length) {
    if (offset + 12 > bytes.length) fail('Image PNG tronquée.');
    const length = u32be(bytes, offset);
    const type = ascii(bytes, offset + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type) || offset + 12 + length > bytes.length) fail('Image PNG invalide.');
    const chunk = bytes.subarray(offset, offset + 12 + length);
    if (crc32(chunk.subarray(4, 8 + length)) !== u32be(bytes, offset + 8 + length)) fail('Image PNG corrompue (CRC).');
    if (offset === 8 && type !== 'IHDR') fail('Image PNG invalide (IHDR manquant).');
    if (type === 'IHDR') {
      if (length !== 13 || width) fail('Image PNG invalide (IHDR).');
      width = u32be(bytes, offset + 8); height = u32be(bytes, offset + 12);
      checkDimensions(width, height);
    }
    if (type === 'IDAT') seenIdat = true;
    if (type === 'IEND') {
      if (length !== 0 || offset + 12 !== bytes.length) fail('Image PNG invalide (IEND).');
      seenIend = true;
    }
    if (!PNG_DROP.has(type)) kept.push(chunk);
    offset += 12 + length;
  }
  if (!width || !seenIdat || !seenIend) fail('Image PNG incomplète.');
  return { contentType: 'image/png', width, height, data: concat(kept) };
}

// --- JPEG ----------------------------------------------------------------
// APP1 (Exif/XMP), les autres segments applicatifs et les commentaires sont
// retirés ; seul APP14 (transformée couleur Adobe, sans donnée personnelle)
// est conservé pour ne pas altérer les couleurs.
function validateJpeg(bytes) {
  let offset = 2, width = 0, height = 0, seenScan = false;
  const kept = [bytes.subarray(0, 2)];
  while (offset < bytes.length) {
    if (bytes[offset] !== 0xff) fail('Image JPEG invalide.');
    let marker = bytes[offset + 1];
    while (marker === 0xff) { offset++; marker = bytes[offset + 1]; } // bourrage
    if (marker === undefined || marker === 0x00 || marker === 0xd8) fail('Image JPEG invalide.');
    if (marker === 0xd9) fail('Image JPEG sans données image.'); // EOI avant SOS
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { // marqueurs sans segment
      kept.push(bytes.subarray(offset, offset + 2)); offset += 2; continue;
    }
    if (offset + 4 > bytes.length) fail('Image JPEG tronquée.');
    const length = u16be(bytes, offset + 2);
    if (length < 2 || offset + 2 + length > bytes.length) fail('Image JPEG tronquée.');
    const segment = bytes.subarray(offset, offset + 2 + length);
    if (marker >= 0xc0 && marker <= 0xc2) { // SOF0/1/2
      if (length < 6 || width) fail('Image JPEG invalide (SOF).');
      height = u16be(bytes, offset + 5); width = u16be(bytes, offset + 7);
      checkDimensions(width, height);
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker !== 0xfe && (!isApp || marker === 0xee)) kept.push(segment);
    offset += 2 + length;
    if (marker === 0xda) { // SOS : données entropiques jusqu'à EOI, sans rien après
      if (!width) fail('Image JPEG invalide (SOS sans SOF).');
      let i = offset;
      for (;;) {
        if (i + 1 >= bytes.length) fail('Image JPEG tronquée.');
        if (bytes[i] !== 0xff) { i++; continue; }
        const next = bytes[i + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
        if (next === 0xff) { i++; continue; }
        if (next === 0xd9) {
          if (i + 2 !== bytes.length) fail('Image JPEG invalide (données après EOI).');
          kept.push(bytes.subarray(offset, i + 2));
          seenScan = true; offset = bytes.length; break;
        }
        fail('Image JPEG invalide (marqueur dans le scan).');
      }
    }
  }
  if (!width || !seenScan) fail('Image JPEG incomplète.');
  return { contentType: 'image/jpeg', width, height, data: concat(kept) };
}

// --- WebP ----------------------------------------------------------------
// Chunks EXIF/XMP (et profil ICC) retirés, drapeaux VP8X nettoyés,
// taille RIFF recalculée. Les animations sont refusées.
const WEBP_DROP = new Set(['EXIF', 'XMP ', 'ICCP']);
function validateWebp(bytes) {
  if (bytes.length < 21 || u32le(bytes, 4) !== bytes.length - 8) fail('Image WebP invalide (RIFF).');
  let offset = 12, width = 0, height = 0, seenImage = false;
  const kept = [];
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) fail('Image WebP tronquée.');
    const type = ascii(bytes, offset, 4);
    const length = u32le(bytes, offset + 4);
    const padded = length + (length % 2);
    if (offset + 8 + padded > bytes.length) fail('Image WebP tronquée.');
    const data = offset + 8;
    if (type === 'ANIM' || type === 'ANMF') fail('Avatar WebP animé refusé.');
    if (type === 'VP8X') {
      if (length !== 10 || width) fail('Image WebP invalide (VP8X).');
      width = u24le(bytes, data + 4) + 1; height = u24le(bytes, data + 7) + 1;
      checkDimensions(width, height);
    } else if (type === 'VP8L') {
      if (length < 5 || bytes[data] !== 0x2f) fail('Image WebP invalide (VP8L).');
      const bits = u32le(bytes, data + 1);
      const w = (bits & 0x3fff) + 1, h = ((bits >> 14) & 0x3fff) + 1;
      checkDimensions(w, h);
      if (width && (w !== width || h !== height)) fail('Image WebP incohérente.');
      width = w; height = h; seenImage = true;
    } else if (type === 'VP8 ') {
      if (length < 10 || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) fail('Image WebP invalide (VP8).');
      const wl = (bytes[data + 6] | (bytes[data + 7] << 8)) & 0x3fff; // champs 14 bits petit-boutien
      const hl = (bytes[data + 8] | (bytes[data + 9] << 8)) & 0x3fff;
      checkDimensions(wl, hl);
      if (width && (wl !== width || hl !== height)) fail('Image WebP incohérente.');
      width = wl; height = hl; seenImage = true;
    }
    if (!WEBP_DROP.has(type)) {
      const chunk = new Uint8Array(bytes.subarray(offset, offset + 8 + padded));
      if (type === 'VP8X') chunk[8] &= ~0x2c; // efface ICC (0x20), EXIF (0x08), XMP (0x04)
      kept.push(chunk);
    }
    offset += 8 + padded;
  }
  if (!width || !seenImage) fail('Image WebP incomplète.');
  const body = concat(kept);
  const out = new Uint8Array(12 + body.length);
  out.set(bytes.subarray(0, 12)); out.set(body, 12);
  const riffSize = out.length - 8;
  out[4] = riffSize & 0xff; out[5] = (riffSize >> 8) & 0xff;
  out[6] = (riffSize >> 16) & 0xff; out[7] = (riffSize >> 24) & 0xff;
  return { contentType: 'image/webp', width, height, data: out };
}

function concat(parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) { out.set(part, offset); offset += part.length; }
  return out;
}

// Point d'entrée : octets bruts -> avatar nettoyé, ou Error explicite.
export function validateAvatar(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) fail('Image d\'avatar manquante.');
  if (bytes.length > AVATAR_MAX_BYTES) fail(`Avatar trop volumineux (maximum ${AVATAR_MAX_BYTES / 1024} Kio).`);
  if (PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return validatePng(bytes);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return validateJpeg(bytes);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return validateWebp(bytes);
  fail('Format d\'avatar refusé : PNG, JPEG ou WebP uniquement (SVG et HTML interdits).');
}

// Décodage base64 strict et borné (aucun espace, bourrage canonique).
export function decodeAvatarBase64(image) {
  if (typeof image !== 'string' || image.length === 0 || image.length > AVATAR_MAX_BASE64
    || image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    fail('Image d\'avatar invalide (base64 attendu, 512 Kio maximum).');
  }
  let binary;
  try { binary = atob(image); } catch { fail('Image d\'avatar invalide (base64).'); }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytes.length > AVATAR_MAX_BYTES) fail(`Avatar trop volumineux (maximum ${AVATAR_MAX_BYTES / 1024} Kio).`);
  return bytes;
}
