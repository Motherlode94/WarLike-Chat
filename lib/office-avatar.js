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

function checkDimensions(width, height, maxDimension = AVATAR_MAX_DIMENSION) {
  if (!Number.isInteger(width) || !Number.isInteger(height)
    || width < AVATAR_MIN_DIMENSION || height < AVATAR_MIN_DIMENSION
    || width > maxDimension || height > maxDimension) {
    fail(`Dimensions d'avatar refusées (${AVATAR_MIN_DIMENSION} à ${maxDimension} px par côté).`);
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
// Décodage DEFLATE (RFC 1951) borné, sans dépendance : le flux IDAT doit
// réellement se décompresser, pas seulement avoir la bonne structure.
// La sortie est plafonnée à la taille attendue des pixels (anti-bombe).
const LENGTH_BASE = [3,4,5,6,7,8,9,10,11,13,15,17,19,23,27,31,35,43,51,59,67,83,99,115,131,163,195,227,258];
const LENGTH_EXTRA = [0,0,0,0,0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4,4,4,5,5,5,5,0];
const DIST_BASE = [1,2,3,4,5,7,9,13,17,25,33,49,65,97,129,193,257,385,513,769,1025,1537,2049,3073,4097,6145,8193,12289,16385,24577];
const DIST_EXTRA = [0,0,0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8,8,9,9,10,10,11,11,12,12,13,13];
const CLEN_ORDER = [16,17,18,0,8,7,9,6,10,5,11,4,12,3,13,2,14,1,15];

function inflate(data, maxOutput) {
  let pos = 0, bitBuffer = 0, bitCount = 0;
  // Sortie préallouée à la borne anti-bombe : un Array JS poussé octet par
  // octet coûtait ~40x la taille brute en RSS sur un PNG maximal valide
  // (revue Best seq 158). `written` remplace out.length partout.
  const out = new Uint8Array(maxOutput);
  let written = 0;
  const bits = count => {
    while (bitCount < count) {
      if (pos >= data.length) fail('Image PNG corrompue (IDAT tronqué).');
      bitBuffer |= data[pos++] << bitCount;
      bitCount += 8;
    }
    const value = bitBuffer & ((1 << count) - 1);
    bitBuffer >>= count; bitCount -= count;
    return value;
  };
  // Table de Huffman canonique : longueurs par symbole -> décodeur.
  const huffman = lengths => {
    const counts = new Array(16).fill(0);
    for (const length of lengths) counts[length]++;
    if (!counts.some((count, length) => length && count)) fail('Image PNG corrompue (IDAT).');
    counts[0] = 0;
    const offsets = new Array(16).fill(0);
    for (let length = 1; length < 16; length++) offsets[length] = offsets[length - 1] + counts[length - 1];
    const symbols = new Array(lengths.length);
    lengths.forEach((length, symbol) => { if (length) symbols[offsets[length]++] = symbol; });
    return () => {
      let code = 0, first = 0, index = 0;
      for (let length = 1; length < 16; length++) {
        code |= bits(1);
        const count = counts[length];
        if (code - first < count) return symbols[index + (code - first)];
        index += count; first = (first + count) << 1; code <<= 1;
      }
      fail('Image PNG corrompue (IDAT).');
    };
  };
  for (;;) {
    const finalBlock = bits(1);
    const type = bits(2);
    if (type === 0) { // bloc stocké, aligné sur l'octet
      bitBuffer = 0; bitCount = 0;
      if (pos + 4 > data.length) fail('Image PNG corrompue (IDAT tronqué).');
      const length = data[pos] | (data[pos + 1] << 8);
      const complement = data[pos + 2] | (data[pos + 3] << 8);
      pos += 4;
      if (length !== (complement ^ 0xffff) || pos + length > data.length) fail('Image PNG corrompue (IDAT).');
      if (written + length > maxOutput) fail('Image PNG corrompue (IDAT trop grand).');
      out.set(data.subarray(pos, pos + length), written);
      written += length; pos += length;
    } else if (type === 1 || type === 2) {
      let literalLengths, distanceLengths;
      if (type === 1) { // tables fixes RFC 1951
        literalLengths = [...Array(144).fill(8), ...Array(112).fill(9), ...Array(24).fill(7), ...Array(8).fill(8)];
        distanceLengths = Array(32).fill(5);
      } else { // tables dynamiques
        const literalCount = bits(5) + 257;
        const distanceCount = bits(5) + 1;
        const clenCount = bits(4) + 4;
        if (literalCount > 288 || distanceCount > 32) fail('Image PNG corrompue (IDAT).');
        const clenLengths = Array(19).fill(0);
        for (let i = 0; i < clenCount; i++) clenLengths[CLEN_ORDER[i]] = bits(3);
        const decodeClen = huffman(clenLengths);
        const lengths = [];
        while (lengths.length < literalCount + distanceCount) {
          const symbol = decodeClen();
          if (symbol < 16) lengths.push(symbol);
          else if (symbol === 16) {
            if (!lengths.length) fail('Image PNG corrompue (IDAT).');
            const repeat = 3 + bits(2);
            for (let i = 0; i < repeat; i++) lengths.push(lengths[lengths.length - 1]);
          } else if (symbol === 17) {
            const repeat = 3 + bits(3);
            for (let i = 0; i < repeat; i++) lengths.push(0);
          } else {
            const repeat = 11 + bits(7);
            for (let i = 0; i < repeat; i++) lengths.push(0);
          }
        }
        if (lengths.length !== literalCount + distanceCount) fail('Image PNG corrompue (IDAT).');
        literalLengths = lengths.slice(0, literalCount);
        distanceLengths = lengths.slice(literalCount);
      }
      const decodeLiteral = huffman(literalLengths);
      const decodeDistance = huffman(distanceLengths);
      for (;;) {
        const symbol = decodeLiteral();
        if (symbol < 256) {
          if (written >= maxOutput) fail('Image PNG corrompue (IDAT trop grand).');
          out[written++] = symbol;
        } else if (symbol === 256) break;
        else {
          const lengthIndex = symbol - 257;
          if (lengthIndex >= LENGTH_BASE.length) fail('Image PNG corrompue (IDAT).');
          const length = LENGTH_BASE[lengthIndex] + bits(LENGTH_EXTRA[lengthIndex]);
          const distanceSymbol = decodeDistance();
          if (distanceSymbol >= DIST_BASE.length) fail('Image PNG corrompue (IDAT).');
          const distance = DIST_BASE[distanceSymbol] + bits(DIST_EXTRA[distanceSymbol]);
          if (distance > written || written + length > maxOutput) fail('Image PNG corrompue (IDAT).');
          for (let i = 0; i < length; i++) { out[written] = out[written - distance]; written++; }
        }
      }
    } else fail('Image PNG corrompue (IDAT).');
    if (finalBlock) break;
  }
  if (pos !== data.length) fail('Image PNG corrompue (IDAT, données en trop).');
  return out.subarray(0, written);
}

function adler32(bytes) {
  let a = 1, b = 0;
  for (const byte of bytes) { a = (a + byte) % 65521; b = (b + a) % 65521; }
  return ((b << 16) | a) >>> 0;
}

// Taille brute attendue (un octet de filtre par ligne), entrelacement
// Adam7 compris, et contrôle des octets de filtre (0 à 4).
const PNG_CHANNELS = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4};
const PNG_DEPTHS = {0: [1,2,4,8,16], 2: [8,16], 3: [1,2,4,8], 4: [8,16], 6: [8,16]};
const ADAM7 = [[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];
function pngPasses(width, height, bitDepth, colorType, interlace) {
  const bitsPerPixel = PNG_CHANNELS[colorType] * bitDepth;
  const rowBytes = pixels => Math.ceil(pixels * bitsPerPixel / 8);
  if (!interlace) return [{rows: height, rowBytes: rowBytes(width)}];
  return ADAM7.map(([x0, y0, dx, dy]) => {
    const pixels = Math.max(0, Math.ceil((width - x0) / dx));
    const rows = Math.max(0, Math.ceil((height - y0) / dy));
    return pixels && rows ? {rows, rowBytes: rowBytes(pixels)} : null;
  }).filter(Boolean);
}

function validatePng(bytes, maxDimension = AVATAR_MAX_DIMENSION) {
  let offset = 8, width = 0, height = 0, seenIend = false;
  let bitDepth = 0, colorType = -1, interlace = 0;
  const idatParts = [];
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
      checkDimensions(width, height, maxDimension);
      bitDepth = bytes[offset + 16]; colorType = bytes[offset + 17];
      interlace = bytes[offset + 20];
      if (!PNG_DEPTHS[colorType]?.includes(bitDepth)
        || bytes[offset + 18] !== 0 || bytes[offset + 19] !== 0
        || (interlace !== 0 && interlace !== 1)) fail('Image PNG invalide (IHDR).');
    }
    if (type === 'IDAT') idatParts.push(bytes.subarray(offset + 8, offset + 8 + length));
    if (type === 'IEND') {
      if (length !== 0 || offset + 12 !== bytes.length) fail('Image PNG invalide (IEND).');
      seenIend = true;
    }
    if (!PNG_DROP.has(type)) kept.push(chunk);
    offset += 12 + length;
  }
  if (!width || !idatParts.length || !seenIend) fail('Image PNG incomplète.');
  // Le flux IDAT (zlib) doit se décoder pour de bon : en-tête zlib,
  // DEFLATE complet, Adler-32 exact, taille de pixels exacte.
  const stream = concat(idatParts);
  if (stream.length < 6) fail('Image PNG corrompue (IDAT).');
  const cmf = stream[0], flg = stream[1];
  if ((cmf & 0x0f) !== 8 || (cmf >> 4) > 7 || ((cmf << 8) + flg) % 31 !== 0 || (flg & 0x20)) {
    fail('Image PNG corrompue (IDAT, en-tête zlib).');
  }
  const passes = pngPasses(width, height, bitDepth, colorType, interlace);
  const expected = passes.reduce((sum, pass) => sum + pass.rows * (1 + pass.rowBytes), 0);
  const raw = inflate(stream.subarray(2, stream.length - 4), expected);
  if (raw.length !== expected) fail('Image PNG corrompue (IDAT, taille de pixels).');
  if (adler32(raw) !== u32be(stream, stream.length - 4)) fail('Image PNG corrompue (IDAT, Adler).');
  let cursor = 0;
  for (const pass of passes) {
    for (let row = 0; row < pass.rows; row++) {
      if (raw[cursor] > 4) fail('Image PNG corrompue (filtre de ligne).');
      cursor += 1 + pass.rowBytes;
    }
  }
  return { contentType: 'image/png', width, height, data: concat(kept) };
}

// --- JPEG ----------------------------------------------------------------
// APP1 (Exif/XMP), les autres segments applicatifs et les commentaires sont
// retirés ; seul APP14 (transformée couleur Adobe, sans donnée personnelle)
// est conservé pour ne pas altérer les couleurs.
function validateJpeg(bytes, maxDimension = AVATAR_MAX_DIMENSION) {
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
      checkDimensions(width, height, maxDimension);
    }
    const isApp = marker >= 0xe0 && marker <= 0xef;
    if (marker !== 0xfe && (!isApp || marker === 0xee)) kept.push(segment);
    offset += 2 + length;
    if (marker === 0xda) { // SOS : données entropiques jusqu'au prochain marqueur
      if (!width) fail('Image JPEG invalide (SOS sans SOF).');
      let i = offset;
      for (;;) {
        if (i + 1 >= bytes.length) fail('Image JPEG tronquée.');
        if (bytes[i] !== 0xff) { i++; continue; }
        const next = bytes[i + 1];
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) { i += 2; continue; }
        if (next === 0xff) { i++; continue; } // bourrage
        if (i === offset) fail('Image JPEG invalide (scan vide).');
        if (next === 0xd9) { // EOI : fin de l'image, rien après
          if (i + 2 !== bytes.length) fail('Image JPEG invalide (données après EOI).');
          kept.push(bytes.subarray(offset, i + 2));
          seenScan = true; offset = bytes.length; break;
        }
        // JPEG progressif (SOF2) : le scan se termine sur un marqueur de
        // segment (DHT, DQT, SOS suivant…) ; on rend la main à la boucle
        // des segments, qui applique les mêmes contrôles (APP/COM retirés,
        // SOF unique, bornes). Un marqueur inconnu ou un second SOF y est
        // refusé comme avant.
        kept.push(bytes.subarray(offset, i));
        seenScan = true; offset = i; break;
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
function validateWebp(bytes, maxDimension = AVATAR_MAX_DIMENSION) {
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
      checkDimensions(width, height, maxDimension);
    } else if (type === 'VP8L') {
      if (length < 5 || bytes[data] !== 0x2f) fail('Image WebP invalide (VP8L).');
      const bits = u32le(bytes, data + 1);
      const w = (bits & 0x3fff) + 1, h = ((bits >> 14) & 0x3fff) + 1;
      checkDimensions(w, h, maxDimension);
      if (width && (w !== width || h !== height)) fail('Image WebP incohérente.');
      width = w; height = h; seenImage = true;
    } else if (type === 'VP8 ') {
      if (length < 10 || bytes[data + 3] !== 0x9d || bytes[data + 4] !== 0x01 || bytes[data + 5] !== 0x2a) fail('Image WebP invalide (VP8).');
      const wl = (bytes[data + 6] | (bytes[data + 7] << 8)) & 0x3fff; // champs 14 bits petit-boutien
      const hl = (bytes[data + 8] | (bytes[data + 9] << 8)) & 0x3fff;
      checkDimensions(wl, hl, maxDimension);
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
export function validateAvatar(bytes, maxBytes = AVATAR_MAX_BYTES, maxDimension = AVATAR_MAX_DIMENSION) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) fail('Image d\'avatar manquante.');
  if (bytes.length > maxBytes) fail(`Avatar trop volumineux (maximum ${maxBytes / 1024} Kio).`);
  if (PNG_SIGNATURE.every((byte, i) => bytes[i] === byte)) return validatePng(bytes, maxDimension);
  if (bytes[0] === 0xff && bytes[1] === 0xd8) return validateJpeg(bytes, maxDimension);
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return validateWebp(bytes, maxDimension);
  fail('Format d\'avatar refusé : PNG, JPEG ou WebP uniquement (SVG et HTML interdits).');
}

// Décodage base64 strict et borné (aucun espace, bourrage canonique).
export function decodeAvatarBase64(image, maxBytes = AVATAR_MAX_BYTES) {
  if (typeof image !== 'string' || image.length === 0 || image.length > Math.ceil(maxBytes / 3) * 4
    || image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    fail('Image d\'avatar invalide (base64 attendu).');
  }
  let binary;
  try { binary = atob(image); } catch { fail('Image d\'avatar invalide (base64).'); }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  if (bytes.length > maxBytes) fail(`Avatar trop volumineux (maximum ${maxBytes / 1024} Kio).`);
  return bytes;
}
