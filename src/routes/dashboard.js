// Painel individual do usuário ("painel adm individual"):
// perfil, criação de vagas, minhas vagas + candidaturas recebidas,
// minhas candidaturas enviadas, mensagens e disponibilidade.
const express = require('express');
const { db, getProfessions, getProfessionsByIds, getUserProfessionIds, setUserProfessions } = require('../db');
const { requireAuth } = require('../middleware/auth');
const { savePhoto } = require('../services/photos');
const { validateProfessions } = require('../services/professions');
const { createVacancy } = require('../services/vacancies');
const {
  listApplicationsForVacancy,
  listApplicationsForProvider,
  decideApplication,
  completeApplication,
  reviewApplication,
} = require('../services/applications');
const { clampPage, MESSAGE_TTL_DAYS } = require('../services/messages');
const { timeAgo, formatPhone, MESSAGE_TYPE_LABELS } = require('../utils/helpers');

const router = express.Router();
router.use(requireAuth);

const MESSAGES_PER_PAGE = 20;

async function myVacanciesFor(userId) {
  return db.prepare(`
    SELECT v.*, p.name AS profession_name,
      (SELECT COUNT(*) FROM applications a WHERE a.vacancy_id = v.id) AS application_count
    FROM vacancies v JOIN professions p ON p.id = v.profession_id
    WHERE v.seeker_id = ?
    ORDER BY v.created_at DESC
  `).all(userId);
}

/** Profissões do prestador (pode ter várias). */
async function myProfessionsFor(user) {
  if (!user || !user.is_provider) return [];
  return getProfessionsByIds(await getUserProfessionIds(user.id));
}

/* ---------- Visão geral ---------- */
router.get('/painel', async (req, res) => {
  // Conta de loja é exclusiva: usa o painel da loja, não o de vagas/serviços.
  if (req.user.is_store) return res.redirect('/painel/loja');
  const myVacancies = await myVacanciesFor(req.user.id);

  // "Refazer solicitação": copia os dados de uma vaga expirada/recusada do próprio usuário.
  let values;
  let refazer = false;
  if (req.query.refazer) {
    const old = await db.prepare(
      'SELECT profession_id, title, description FROM vacancies WHERE id = ? AND seeker_id = ?'
    ).get(Number(req.query.refazer), req.user.id);
    if (old) {
      values = { ...old };
      refazer = true;
    }
  }

  res.render('dashboard', {
    title: 'Painel — PMW Vagas',
    myVacancies,
    pendingVacancies: myVacancies.filter((v) => v.status === 'pending'),
    myApplications: (await listApplicationsForProvider(req.user.id)).map((a) => ({ ...a, time_ago: timeAgo(a.created_at) })),
    professions: await getProfessions(),
    myProfessions: await myProfessionsFor(req.user),
    unread: (await db.prepare('SELECT COUNT(*) c FROM messages WHERE receiver_id = ? AND read_at IS NULL').get(req.user.id)).c,
    phoneFormatted: formatPhone(req.user.phone),
    values,
    refazer,
  });
});

/* ---------- Criar vaga (profissão obrigatória antes da descrição) ---------- */
router.post('/painel/vagas', async (req, res) => {
  const result = await createVacancy(req.user, req.body);
  if (!result.ok) {
    const myVacancies = await myVacanciesFor(req.user.id);
    return res.status(400).render('dashboard', {
      title: 'Painel — PMW Vagas',
      errors: result.errors,
      myVacancies,
      pendingVacancies: myVacancies.filter((v) => v.status === 'pending'),
      myApplications: (await listApplicationsForProvider(req.user.id)).map((a) => ({ ...a, time_ago: timeAgo(a.created_at) })),
      professions: await getProfessions(),
      myProfessions: await myProfessionsFor(req.user),
      phoneFormatted: formatPhone(req.user.phone),
      values: req.body,
    });
  }
  res.redirect('/painel?ok=vaga-criada');
});

/* ---------- Responder candidaturas ---------- */
router.post('/painel/candidaturas/:id/decisao', async (req, res) => {
  const decision = req.body.decision === 'accept' ? 'accept' : 'reject';
  const result = await decideApplication(req.user, Number(req.params.id), decision, req.body.reason || '');
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect(req.get('referer') || '/painel');
});

router.post('/painel/candidaturas/:id/concluir', async (req, res) => {
  const result = await completeApplication(req.user, Number(req.params.id));
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect(req.get('referer') || '/painel');
});

router.post('/painel/candidaturas/:id/avaliar', async (req, res) => {
  const result = await reviewApplication(req.user, Number(req.params.id), req.body.rating);
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect(req.get('referer') || '/painel');
});

/* ---------- Disponibilidade do prestador ---------- */
router.post('/painel/disponibilidade', async (req, res) => {
  const available = req.body.available === '1' ? 1 : 0;
  await db.prepare('UPDATE users SET is_available = ? WHERE id = ?').run(available, req.user.id);
  res.redirect('/painel');
});

/* ---------- Editar perfil ---------- */
router.get('/painel/perfil', async (req, res) => {
  res.render('profile', {
    title: 'Meu perfil — PMW Vagas',
    professions: await getProfessions(),
    selectedProfessionIds: await getUserProfessionIds(req.user.id),
    errors: [],
    phoneFormatted: formatPhone(req.user.phone),
  });
});

router.post('/painel/perfil', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const about = String(req.body.about || '').trim().slice(0, 500);
  const field = (key, max) => req.body[key] !== undefined
    ? String(req.body[key] || '').trim().slice(0, max)
    : String(req.user[key] || '').slice(0, max);
  const address = field('address', 300);
  const neighborhood = field('neighborhood', 120);
  const city = field('city', 120);
  const errors = [];

  if (name.length < 3) errors.push('Nome inválido.');

  // Prestadores podem ter quantas profissões quiserem — mas pelo menos uma.
  let professionSelection = { ids: [], validIds: [], allValid: true };
  if (req.user.is_provider) {
    professionSelection = await validateProfessions(req.body);
    if (!professionSelection.ids.length) {
      errors.push('Prestadores devem escolher pelo menos uma profissão (pode adicionar várias).');
    } else if (!professionSelection.allValid) {
      errors.push('Uma das profissões escolhidas é inválida. Remova e escolha novamente.');
    }
  }

  if (errors.length) {
    return res.status(400).render('profile', {
      title: 'Meu perfil — PMW Vagas',
      professions: await getProfessions(),
      selectedProfessionIds: req.user.is_provider
        ? professionSelection.validIds
        : await getUserProfessionIds(req.user.id),
      errors,
      phoneFormatted: formatPhone(req.user.phone),
    });
  }

  if (req.file) {
    const photoUrl = await savePhoto(req.file);
    await db.prepare('UPDATE users SET photo = ? WHERE id = ?').run(photoUrl, req.user.id);
  }
  await db.prepare('UPDATE users SET name = ?, about = ?, address = ?, neighborhood = ?, city = ? WHERE id = ?')
    .run(name, about, address, neighborhood, city, req.user.id);
  if (req.user.is_provider) {
    await setUserProfessions(req.user.id, professionSelection.validIds);
  }

  res.redirect('/painel/perfil?ok=1');
});

/* ---------- Painel de mensagens (mais novas primeiro, paginado) ---------- */
router.get('/painel/mensagens', async (req, res) => {
  const userId = req.user.id;
  const tab = req.query.aba === 'enviadas' ? 'enviadas' : 'recebidas';

  const receivedTotal = (await db.prepare('SELECT COUNT(*) c FROM messages WHERE receiver_id = ?').get(userId)).c;
  const sentTotal = (await db.prepare('SELECT COUNT(*) c FROM messages WHERE sender_id = ?').get(userId)).c;
  const rPager = clampPage(req.query.r, MESSAGES_PER_PAGE, receivedTotal);
  const sPager = clampPage(req.query.s, MESSAGES_PER_PAGE, sentTotal);

  const received = (await db.prepare(`
    SELECT m.*, u.name AS sender_name, u.photo AS sender_photo, v.title AS vacancy_title
    FROM messages m
    JOIN users u ON u.id = m.sender_id
    LEFT JOIN vacancies v ON v.id = m.vacancy_id
    WHERE m.receiver_id = ?
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ? OFFSET ?
  `).all(userId, rPager.perPage, rPager.offset)).map((m) => ({
    ...m,
    time_ago: timeAgo(m.created_at),
    type_label: MESSAGE_TYPE_LABELS[m.type] || 'Mensagem',
  }));

  const sent = (await db.prepare(`
    SELECT m.*, u.name AS receiver_name, v.title AS vacancy_title
    FROM messages m
    JOIN users u ON u.id = m.receiver_id
    LEFT JOIN vacancies v ON v.id = m.vacancy_id
    WHERE m.sender_id = ?
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ? OFFSET ?
  `).all(userId, sPager.perPage, sPager.offset)).map((m) => ({
    ...m,
    time_ago: timeAgo(m.created_at),
    type_label: MESSAGE_TYPE_LABELS[m.type] || 'Mensagem',
  }));

  res.render('messages', {
    title: 'Mensagens — PMW Vagas',
    tab,
    received,
    sent,
    receivedTotal,
    sentTotal,
    pagerR: { ...rPager, param: 'r', extra: '&aba=recebidas' },
    pagerS: { ...sPager, param: 's', extra: '&aba=enviadas' },
    messageTtlDays: MESSAGE_TTL_DAYS,
  });
});

router.post('/painel/mensagens/:id/lida', async (req, res) => {
  await db.prepare("UPDATE messages SET read_at = datetime('now') WHERE id = ? AND receiver_id = ? AND read_at IS NULL")
    .run(Number(req.params.id), req.user.id);
  res.redirect('/painel/mensagens');
});

router.post('/painel/mensagens/todas-lidas', async (req, res) => {
  await db.prepare("UPDATE messages SET read_at = datetime('now') WHERE receiver_id = ? AND read_at IS NULL").run(req.user.id);
  res.redirect('/painel/mensagens');
});

module.exports = router;
