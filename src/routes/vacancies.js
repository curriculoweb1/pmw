// Vagas: listagem pública, detalhe e candidatura.
const express = require('express');
const { db, getProfessions } = require('../db');
const { getVacancyFull, listApprovedVacancies } = require('../services/vacancies');
const { getUserApplicationForVacancy, listApplicationsForVacancy, applyToVacancy } = require('../services/applications');
const { requireAuth } = require('../middleware/auth');
const { timeAgo, formatPhone } = require('../utils/helpers');

const router = express.Router();

/** Texto curto e sem quebras para a prévia do link (WhatsApp, Facebook, X…). */
function shareText(text, max = 180) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

// Todas as vagas públicas (aprovadas), com filtro opcional por profissão.
router.get('/vagas', async (req, res) => {
  const professionId = req.query.profissao ? Number(req.query.profissao) : null;
  const vacancies = await listApprovedVacancies(professionId || null);
  const profession = professionId
    ? await db.prepare('SELECT * FROM professions WHERE id = ?').get(professionId)
    : null;
  res.render('vacancies', {
    title: 'Vagas de trabalho — PMW Vagas',
    metaTitle: profession ? `Vagas de ${profession.name} — PMW Vagas` : 'Vagas de trabalho — PMW Vagas',
    metaDescription: profession
      ? `Vagas de ${profession.name} aprovadas e atualizadas no PMW Vagas. Veja detalhes e candidate-se.`
      : 'Veja vagas de trabalho aprovadas por profissão no PMW Vagas. As oportunidades ficam no ar por 7 dias — candidate-se pela plataforma.',
    vacancies: vacancies.map((v) => ({ ...v, time_ago: timeAgo(v.created_at) })),
    professions: await getProfessions(),
    selectedProfession: profession,
  });
});

router.get('/vaga/:id', async (req, res) => {
  const vacancy = await getVacancyFull(Number(req.params.id));
  if (!vacancy) return res.status(404).render('error', { title: 'Vaga não encontrada', message: 'Esta vaga não existe.' });
  if (vacancy.status === 'pending' && (!req.user || (req.user.role !== 'admin' && req.user.id !== vacancy.seeker_id))) {
    return res.status(404).render('error', { title: 'Vaga não encontrada', message: 'Esta vaga ainda está em análise.' });
  }
  // Vaga expirada (7 dias) some para o público; só o contratante e o admin ainda veem.
  if (vacancy.status === 'expired' && (!req.user || (req.user.role !== 'admin' && req.user.id !== vacancy.seeker_id))) {
    return res.status(404).render('error', {
      title: 'Vaga expirada',
      message: 'Esta vaga ficou publicada por 7 dias e expirou. O contratante precisa publicar uma nova vaga.',
    });
  }

  const myApplication = req.user ? await getUserApplicationForVacancy(req.user.id, vacancy.id) : null;
  const applications = (req.user && req.user.id === vacancy.seeker_id) ? await listApplicationsForVacancy(vacancy.id) : [];

  // Prévia ao compartilhar o link: título, descrição e foto do contratante.
  const seekerPhoto = /^\/fotos\/\d+$/.test(String(vacancy.seeker_photo || '')) ? vacancy.seeker_photo : null;
  const description = shareText(vacancy.description);
  res.render('vacancy_detail', {
    title: `${vacancy.title} — PMW Vagas`,
    metaTitle: `${vacancy.title} — ${vacancy.profession_name} | PMW Vagas`,
    metaDescription: description
      ? `${vacancy.profession_name}: ${description}`
      : `Vaga de ${vacancy.profession_name} no PMW Vagas.`,
    metaImage: seekerPhoto || '/img/share.jpg',
    metaImageWidth: seekerPhoto ? null : 1200,
    metaImageHeight: seekerPhoto ? null : 630,
    metaType: 'article',
    metaUrl: res.locals.absoluteUrl(`/vaga/${vacancy.id}`),
    vacancy: { ...vacancy, time_ago: timeAgo(vacancy.created_at) },
    myApplication,
    applications,
    seekerContact: req.user ? formatPhone(vacancy.seeker_phone) : null,
  });
});

// Candidatura (somente logados; prestador ocupado não pode; sem repetir antes da resposta).
router.post('/vaga/:id/candidatar', requireAuth, async (req, res) => {
  const result = await applyToVacancy(req.user, Number(req.params.id));
  if (!result.ok) {
    return res.status(400).render('error', { title: 'Não foi possível se candidatar', message: result.error });
  }
  res.redirect(`/vaga/${req.params.id}?candidatura=ok`);
});

module.exports = router;
