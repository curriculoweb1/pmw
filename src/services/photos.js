// Fotos de perfil armazenadas no banco (BLOB/BYTEA).
// Funciona na Vercel, onde o disco da função é somente leitura/efêmero.
// Antes de guardar, a imagem é redimensionada e convertida para WEBP (qualidade
// moderada) para ocupar o mínimo de dados possível — o avatar é exibido em até 72px.
const sharp = require('sharp');
const { db } = require('../db');

const PHOTO_MAX_PX = 256;
const PHOTO_WEBP_QUALITY = 70;

function matchesMagic(buffer, mime) {
  if (!buffer || buffer.length < 12) return false;
  if (mime === 'image/png') {
    return buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  }
  if (mime === 'image/jpeg') {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mime === 'image/webp') {
    return buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP';
  }
  return false;
}

/** Redimensiona (corte quadrado, sem aumentar) e converte para WEBP leve. */
async function optimizePhoto(buffer) {
  try {
    return await sharp(buffer, { failOn: 'error' })
      .rotate() // respeita a orientação EXIF antes de cortar
      .resize(PHOTO_MAX_PX, PHOTO_MAX_PX, {
        fit: 'cover',
        position: 'attention', // prioriza rostos/área de interesse no corte
        withoutEnlargement: true,
      })
      .webp({ quality: PHOTO_WEBP_QUALITY, effort: 4 })
      .toBuffer();
  } catch (e) {
    throw new Error('Formato de foto inválido ou imagem corrompida. Use JPG, PNG ou WEBP.');
  }
}

/** Salva o arquivo enviado pelo multer (memoryStorage) já otimizado e devolve a URL pública. */
async function savePhoto(file) {
  if (!file || !file.buffer || !file.buffer.length) return null;
  if (!matchesMagic(file.buffer, file.mimetype)) {
    throw new Error('Formato de foto inválido. Use JPG, PNG ou WEBP.');
  }
  const optimized = await optimizePhoto(file.buffer);
  const info = await db.prepare('INSERT INTO photos (mime, data) VALUES (?, ?)').run('image/webp', optimized);
  return '/fotos/' + info.lastInsertRowid;
}

async function getPhoto(id) {
  return db.prepare('SELECT mime, data FROM photos WHERE id = ?').get(id);
}

module.exports = { savePhoto, getPhoto, optimizePhoto, PHOTO_MAX_PX };
