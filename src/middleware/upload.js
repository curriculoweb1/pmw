// Upload de foto de perfil (multer, memória) — apenas imagens, tamanho limitado.
// O arquivo é gravado no banco por src/services/photos.js (sem depender do disco).
const multer = require('multer');

const ALLOWED = new Set(['image/jpeg', 'image/png', 'image/webp']);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 }, // 4 MB
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED.has(file.mimetype)) {
      return cb(new Error('Formato de foto inválido. Use JPG, PNG ou WEBP.'));
    }
    cb(null, true);
  },
});

module.exports = { upload };
