// Página inicial: carrosséis de vagas por profissão + vitrine de profissões.
const express = require('express');
const { db, getProfessions } = require('../db');
const { approvedVacanciesGroupedByProfession } = require('../services/vacancies');
const { getProvidersGroupedByProfession } = require('../services/ranking');

const router = express.Router();

router.get('/', async (req, res) => {
  const groups = await approvedVacanciesGroupedByProfession();
  const stats = {
    vacancies: (await db.prepare("SELECT COUNT(*) c FROM vacancies WHERE status='approved'").get()).c,
    providers: (await db.prepare('SELECT COUNT(*) c FROM users WHERE is_provider=1').get()).c,
    professions: (await db.prepare('SELECT COUNT(*) c FROM professions').get()).c,
  };
  res.render('home', {
    title: 'PMW Vagas — Profissionais e vagas de trabalho',
    metaTitle: 'PMW Vagas — Profissionais e vagas de trabalho',
    metaDescription: 'Encontre profissionais avaliados por profissão ou publique sua vaga grátis. Construção Civil, reformas, beleza, tecnologia e muito mais — tudo no PMW Vagas.',
    groups,
    professions: await getProfessions(),
    rankingPreview: (await getProvidersGroupedByProfession()).slice(0, 1), // Construção Civil em destaque
    stats,
  });
});

module.exports = router;
