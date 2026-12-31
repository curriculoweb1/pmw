// Busca de profissional por nome ou telefone.
const express = require('express');
const { searchProviders } = require('../services/search');

const router = express.Router();

router.get('/buscar', async (req, res) => {
  const q = String(req.query.q || '').trim();
  let results = [];
  if (q) results = await searchProviders(q);
  res.render('search', {
    title: 'Buscar profissional — PMW Vagas',
    metaTitle: q ? `Buscar "${q}" — PMW Vagas` : 'Buscar profissional — PMW Vagas',
    metaDescription: 'Busque profissionais por nome ou telefone no PMW Vagas e confira a avaliação de cada um antes de contratar.',
    metaRobots: 'noindex, follow',
    q,
    results,
    searched: q.length > 0,
  });
});

module.exports = router;
