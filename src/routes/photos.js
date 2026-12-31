// Entrega as fotos de perfil guardadas no banco.
const express = require('express');
const { getPhoto } = require('../services/photos');

const router = express.Router();

router.get('/fotos/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) return res.status(404).end();

  const photo = await getPhoto(id);
  if (!photo) return res.status(404).end();

  res.set('Content-Type', photo.mime);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.send(Buffer.from(photo.data));
});

module.exports = router;
