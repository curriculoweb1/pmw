// Regras de negócio das vagas.
const { db } = require('../db');
const { containsPhone } = require('../utils/phone');
const { enqueueForVacancy } = require('./queue');
const { expireVacancies, expiryFromNow } = require('./expiry');

async function getVacancyFull(id) {
  return db.prepare(`
    SELECT v.*, p.name AS profession_name, p.category AS profession_category,
           u.name AS seeker_name, u.phone AS seeker_phone, u.photo AS seeker_photo
    FROM vacancies v
    JOIN professions p ON p.id = v.profession_id
    JOIN users u ON u.id = v.seeker_id
    WHERE v.id = ?
  `).get(id);
}

async function listApprovedVacancies(professionId = null) {
  // Garante que vagas com mais de 7 dias já saiam da lista antes da consulta.
  await expireVacancies();
  const params = [];
  let sql = `
    SELECT v.*, p.name AS profession_name, p.category AS profession_category, u.name AS seeker_name
    FROM vacancies v
    JOIN professions p ON p.id = v.profession_id
    JOIN users u ON u.id = v.seeker_id
    WHERE v.status = 'approved' AND (v.expires_at IS NULL OR v.expires_at > datetime('now'))`;
  if (professionId) {
    sql += ' AND v.profession_id = ?';
    params.push(professionId);
  }
  sql += ' ORDER BY v.created_at DESC';
  return db.prepare(sql).all(...params);
}

/** Vagas aprovadas agrupadas por profissão (para os carrosséis da home). */
async function approvedVacanciesGroupedByProfession() {
  const all = await listApprovedVacancies();
  const byProfession = new Map();
  for (const v of all) {
    if (!byProfession.has(v.profession_id)) {
      byProfession.set(v.profession_id, { profession_id: v.profession_id, profession_name: v.profession_name, category: v.profession_category, vacancies: [] });
    }
    byProfession.get(v.profession_id).vacancies.push(v);
  }
  // Construção Civil primeiro, depois demais por nome.
  return [...byProfession.values()].sort((a, b) => {
    if (a.category === 'Construção Civil' && b.category !== 'Construção Civil') return -1;
    if (b.category === 'Construção Civil' && a.category !== 'Construção Civil') return 1;
    return a.profession_name.localeCompare(b.profession_name, 'pt-BR');
  });
}

/**
 * Cria vaga (sempre entra em aprovação manual do administrador).
 * Regras: profissão obrigatória antes da descrição; proibido telefone na descrição.
 */
async function createVacancy(user, { profession_id, title, description }) {
  const errors = [];

  const profession = profession_id
    ? await db.prepare('SELECT * FROM professions WHERE id = ?').get(Number(profession_id))
    : null;
  if (!profession) errors.push('Escolha o tipo de profissional (obrigatório antes da descrição).');

  const titleClean = String(title || '').trim();
  const descClean = String(description || '').trim();

  if (!errors.length) {
    if (titleClean.length < 5) errors.push('Título muito curto (mínimo 5 caracteres).');
    if (descClean.length < 20) errors.push('Descrição muito curta (mínimo 20 caracteres).');
    if (containsPhone(descClean) || containsPhone(titleClean)) {
      errors.push('Não é permitido colocar número de telefone na descrição da vaga. Use o painel de mensagens para falar com os candidatos.');
    }
  }

  if (errors.length) return { ok: false, errors };

  const info = await db.prepare(`
    INSERT INTO vacancies (seeker_id, profession_id, title, description, status)
    VALUES (?, ?, ?, ?, 'pending')
  `).run(user.id, profession.id, titleClean, descClean);

  return { ok: true, vacancyId: info.lastInsertRowid };
}

/** Aprovação manual feita pelo administrador do site. */
async function decideVacancy(vacancyId, decision, reason = '') {
  const vacancy = await getVacancyFull(vacancyId);
  if (!vacancy || vacancy.status !== 'pending') {
    return { ok: false, error: 'Vaga não encontrada ou já analisada.' };
  }

  if (decision === 'approve') {
    // A publicação aprovada fica visível por 7 dias (expira sozinha depois).
    const upd = await db.prepare(`
      UPDATE vacancies
      SET status = 'approved', decided_at = datetime('now'), expires_at = ?, rejection_reason = ''
      WHERE id = ? AND status = 'pending'
    `).run(expiryFromNow(), vacancyId);
    if (!upd.changes) return { ok: false, error: 'Vaga não encontrada ou já analisada.' };
    await db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
      VALUES (?, ?, ?, 'approved', ?)
    `).run(vacancy.seeker_id, vacancy.seeker_id, vacancyId,
      `Sua vaga "${vacancy.title}" foi aprovada e já está publicada na página inicial. Ela fica visível por até 7 dias; se não conseguir contratar ninguém, será preciso refazer a solicitação.`);
    // Fila de pedidos de contratação para os prestadores da profissão.
    const enq = await enqueueForVacancy(vacancyId);
    return { ok: true, queued: enq.queued };
  }

  if (decision === 'reject') {
    await db.prepare("UPDATE vacancies SET status = 'rejected', decided_at = datetime('now'), rejection_reason = ? WHERE id = ?")
      .run(String(reason || '').trim(), vacancyId);
    await db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
      VALUES (?, ?, ?, 'rejected_vacancy', ?)
    `).run(vacancy.seeker_id, vacancy.seeker_id, vacancyId,
      `Sua vaga "${vacancy.title}" foi recusada.${reason ? ' Motivo: ' + reason : ''}`);
    return { ok: true };
  }

  return { ok: false, error: 'Decisão inválida.' };
}

/**
 * Exclusão definitiva de uma vaga pelo administrador (publicação).
 * Remove candidaturas e convites ligados; preserva mensagens e avaliações
 * (desvinculando o vacancy_id) para manter o histórico e o ranking.
 */
async function deleteVacancy(vacancyId) {
  const vacancy = await getVacancyFull(vacancyId);
  if (!vacancy) return { ok: false, error: 'Vaga não encontrada.' };

  await db.prepare('UPDATE messages SET vacancy_id = NULL WHERE vacancy_id = ?').run(vacancyId);
  await db.prepare('UPDATE reviews SET vacancy_id = NULL WHERE vacancy_id = ?').run(vacancyId);
  await db.prepare('DELETE FROM applications WHERE vacancy_id = ?').run(vacancyId);
  await db.prepare('DELETE FROM outreach_queue WHERE vacancy_id = ?').run(vacancyId);
  const del = await db.prepare('DELETE FROM vacancies WHERE id = ?').run(vacancyId);
  return { ok: del.changes > 0, error: del.changes > 0 ? null : 'Não foi possível excluir a vaga.' };
}

module.exports = {
  getVacancyFull,
  listApprovedVacancies,
  approvedVacanciesGroupedByProfession,
  createVacancy,
  decideVacancy,
  deleteVacancy,
};
