// Regras de candidatura: fila por vaga, resposta obrigatória antes de nova candidatura,
// prestadores ocupados (trabalhando) não podem se candidatar.
const { db } = require('../db');
const { getVacancyFull } = require('./vacancies');
const { expireVacancies } = require('./expiry');

async function getApplication(id) {
  return db.prepare(`
    SELECT a.*, v.title AS vacancy_title, v.seeker_id AS vacancy_seeker_id, v.status AS vacancy_status,
           v.profession_id, u.name AS provider_name, u.phone AS provider_phone, u.photo AS provider_photo,
           u.is_available AS provider_available, p.name AS profession_name
    FROM applications a
    JOIN vacancies v ON v.id = a.vacancy_id
    JOIN users u ON u.id = a.provider_id
    JOIN professions p ON p.id = v.profession_id
    WHERE a.id = ?
  `).get(id);
}

async function getUserApplicationForVacancy(userId, vacancyId) {
  return db.prepare('SELECT * FROM applications WHERE provider_id = ? AND vacancy_id = ?').get(userId, vacancyId);
}

async function listApplicationsForVacancy(vacancyId) {
  return db.prepare(`
    SELECT a.*, u.name AS provider_name, u.phone AS provider_phone, u.photo AS provider_photo,
           u.is_available AS provider_available, COALESCE(r.avg_rating,0) AS avg_rating
    FROM applications a
    JOIN users u ON u.id = a.provider_id
    LEFT JOIN (SELECT reviewee_id, AVG(rating) avg_rating FROM reviews GROUP BY reviewee_id) r ON r.reviewee_id = u.id
    WHERE a.vacancy_id = ?
    ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'accepted' THEN 1 WHEN 'completed' THEN 2 ELSE 3 END, a.created_at DESC
  `).all(vacancyId);
}

async function listApplicationsForProvider(providerId) {
  return db.prepare(`
    SELECT a.*, v.title AS vacancy_title, v.status AS vacancy_status, v.seeker_id,
           u.name AS seeker_name, u.phone AS seeker_phone, u.photo AS seeker_photo, p.name AS profession_name
    FROM applications a
    JOIN vacancies v ON v.id = a.vacancy_id
    JOIN users u ON u.id = v.seeker_id
    JOIN professions p ON p.id = v.profession_id
    WHERE a.provider_id = ?
    ORDER BY a.created_at DESC
  `).all(providerId);
}

/**
 * Candidatura a uma vaga.
 * Bloqueios: precisa estar logado (garantido na rota), vaga aprovada e aberta,
 * não pode candidatar-se à própria vaga, não pode estar "trabalhando" (ocupado),
 * e não pode repetir candidatura enquanto não houver resposta (pending/accepted).
 * Após recusa (resposta dada), pode tentar novamente.
 */
async function applyToVacancy(user, vacancyId) {
  await expireVacancies(); // vaga com mais de 7 dias não aceita novas candidaturas
  const vacancy = await getVacancyFull(vacancyId);
  if (!vacancy) return { ok: false, error: 'Vaga não encontrada.' };
  if (vacancy.status === 'pending') return { ok: false, error: 'Esta vaga ainda está em análise.' };
  if (vacancy.status === 'expired') {
    return { ok: false, error: 'Esta vaga expirou após 7 dias sem contratação e não está mais aberta para candidaturas.' };
  }
  if (vacancy.status !== 'approved') return { ok: false, error: 'Esta vaga não está aberta para candidaturas.' };
  if (vacancy.seeker_id === user.id) return { ok: false, error: 'Você não pode se candidatar à sua própria vaga.' };

  if (!user.is_available) {
    return { ok: false, error: 'Você está marcado como "trabalhando". Fique disponível no painel para se candidatar a novas vagas.' };
  }

  const existing = await getUserApplicationForVacancy(user.id, vacancyId);
  if (existing) {
    if (existing.status === 'pending') {
      return { ok: false, error: 'Você já se candidatou e a resposta ainda não chegou. Aguarde.' };
    }
    if (existing.status === 'accepted') {
      return { ok: false, error: 'Sua candidatura já foi aceita para esta vaga.' };
    }
  }

  if (existing && existing.status === 'rejected') {
    // Nova tentativa permitida: reaproveita o registro (mantém 1 candidatura por vaga).
    await db.prepare("UPDATE applications SET status = 'pending', created_at = datetime('now'), decided_at = NULL WHERE id = ?")
      .run(existing.id);
  } else {
    await db.prepare('INSERT INTO applications (vacancy_id, provider_id, status) VALUES (?, ?, ?)')
      .run(vacancyId, user.id, 'pending');
  }

  await db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
    VALUES (?, ?, ?, 'general', ?)
  `).run(user.id, vacancy.seeker_id, vacancyId,
    `${user.name} se candidatou à vaga "${vacancy.title}".`);

  return { ok: true };
}

/** Contratante (ou administrador, no painel adm) aceita ou recusa uma candidatura. */
async function decideApplication(owner, applicationId, decision, reason = '', asAdmin = false) {
  await expireVacancies(); // vaga vencida não pode mais ser aceita/recusada
  const app = await getApplication(applicationId);
  if (!app) return { ok: false, error: 'Candidatura não encontrada.' };
  if (!asAdmin && app.vacancy_seeker_id !== owner.id) return { ok: false, error: 'Esta vaga não é sua.' };
  // No painel do administrador, as mensagens saem em nome do contratante da vaga.
  const actor = asAdmin
    ? (await db.prepare('SELECT * FROM users WHERE id = ?').get(app.vacancy_seeker_id)) || owner
    : owner;
  if (app.status !== 'pending') return { ok: false, error: 'Esta candidatura já foi respondida.' };
  if (app.vacancy_status === 'expired') {
    return { ok: false, error: 'Esta vaga expirou após 7 dias sem contratação. Publique uma nova vaga para continuar.' };
  }
  if (app.vacancy_status !== 'approved') return { ok: false, error: 'A vaga não está mais aberta.' };

  if (decision === 'accept') {
    await db.prepare("UPDATE applications SET status = 'accepted', decided_at = datetime('now') WHERE id = ?").run(applicationId);
    await db.prepare("UPDATE vacancies SET status = 'filled' WHERE id = ?").run(app.vacancy_id);
    // Prestador contratado passa a "trabalhando": não aparece como opção em novas vagas.
    await db.prepare('UPDATE users SET is_available = 0 WHERE id = ?').run(app.provider_id);
    await db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
      VALUES (?, ?, ?, 'accepted', ?)
    `).run(actor.id, app.provider_id, app.vacancy_id,
      `Boa notícia! Sua candidatura para "${app.vacancy_title}" foi ACEITA. Fale diretamente com ${actor.name} (tel. ${actor.phone}).`);
    // Demais candidaturas pendentes são recusadas automaticamente (vaga preenchida).
    const others = await db.prepare("SELECT id, provider_id FROM applications WHERE vacancy_id = ? AND id != ? AND status = 'pending'")
      .all(app.vacancy_id, applicationId);
    for (const other of others) {
      await db.prepare("UPDATE applications SET status = 'rejected', decided_at = datetime('now') WHERE id = ?").run(other.id);
      await db.prepare(`
        INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
        VALUES (?, ?, ?, 'rejected', ?)
      `).run(actor.id, other.provider_id, app.vacancy_id,
        `A vaga "${app.vacancy_title}" foi preenchida por outro candidato. Obrigado pela participação!`);
    }
    // Resto da fila de convites desta vaga deixa de ser enviado.
    await db.prepare("UPDATE outreach_queue SET status = 'skipped', processed_at = datetime('now') WHERE vacancy_id = ? AND status = 'pending'")
      .run(app.vacancy_id);
    return { ok: true, filled: true };
  }

  if (decision === 'reject') {
    await db.prepare("UPDATE applications SET status = 'rejected', decided_at = datetime('now') WHERE id = ?").run(applicationId);
    await db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
      VALUES (?, ?, ?, 'rejected', ?)
    `).run(actor.id, app.provider_id, app.vacancy_id,
      `Sua candidatura para "${app.vacancy_title}" não foi selecionada.${reason ? ' Motivo: ' + reason : ''}`);
    return { ok: true };
  }

  return { ok: false, error: 'Decisão inválida.' };
}

/** Contratante marca o serviço como concluído → prestador volta a ficar disponível. */
async function completeApplication(owner, applicationId) {
  const app = await getApplication(applicationId);
  if (!app) return { ok: false, error: 'Candidatura não encontrada.' };
  if (app.vacancy_seeker_id !== owner.id) return { ok: false, error: 'Esta vaga não é sua.' };
  if (app.status !== 'accepted') return { ok: false, error: 'Só é possível concluir um serviço que foi aceito.' };

  await db.prepare("UPDATE applications SET status = 'completed' WHERE id = ?").run(applicationId);
  await db.prepare('UPDATE users SET is_available = 1 WHERE id = ?').run(app.provider_id);
  await db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
    VALUES (?, ?, ?, 'general', ?)
  `).run(owner.id, app.provider_id, app.vacancy_id,
    `O serviço da vaga "${app.vacancy_title}" foi marcado como concluído por ${owner.name}. Você está disponível novamente no site.`);
  return { ok: true };
}

/** Contratante avalia o prestador (1 a 5 estrelas) — alimenta o ranking. */
async function reviewApplication(owner, applicationId, rating) {
  const app = await getApplication(applicationId);
  if (!app) return { ok: false, error: 'Candidatura não encontrada.' };
  if (app.vacancy_seeker_id !== owner.id) return { ok: false, error: 'Esta vaga não é sua.' };
  if (!['accepted', 'completed'].includes(app.status)) {
    return { ok: false, error: 'Só é possível avaliar após aceitar a candidatura.' };
  }
  const rate = Number(rating);
  if (!Number.isInteger(rate) || rate < 1 || rate > 5) {
    return { ok: false, error: 'Nota deve ser de 1 a 5 estrelas.' };
  }
  const already = await db.prepare('SELECT id FROM reviews WHERE vacancy_id = ? AND reviewer_id = ?').get(app.vacancy_id, owner.id);
  if (already) return { ok: false, error: 'Você já avaliou este serviço.' };

  await db.prepare(`
    INSERT INTO reviews (vacancy_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (?, ?, ?, ?, '')
  `).run(app.vacancy_id, owner.id, app.provider_id, rate);
  await db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
    VALUES (?, ?, ?, 'review', ?)
  `).run(owner.id, app.provider_id, app.vacancy_id,
    `Você recebeu uma avaliação de ${rate} estrela(s) pelo serviço "${app.vacancy_title}". Quanto melhor sua nota, mais alto você aparece na lista de profissionais.`);
  return { ok: true };
}

module.exports = {
  getApplication,
  getUserApplicationForVacancy,
  listApplicationsForVacancy,
  listApplicationsForProvider,
  applyToVacancy,
  decideApplication,
  completeApplication,
  reviewApplication,
};
