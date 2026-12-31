// Fila de pedidos de contratação: quando uma vaga é aprovada, o sistema envia
// mensagens de convite aos prestadores daquela profissão seguindo uma fila,
// sem repetir o mesmo profissional para a mesma vaga.
const { db } = require('../db');
const { expireVacancies } = require('./expiry');
const { purgeOldMessages } = require('./messages');

/**
 * Enfileira convites da vaga para prestadores disponíveis da profissão.
 * Rodízio: quem recebeu menos mensagens entra primeiro na fila.
 */
async function enqueueForVacancy(vacancyId) {
  const vacancy = await db.prepare('SELECT * FROM vacancies WHERE id = ?').get(vacancyId);
  // Só vagas aprovadas e dentro do prazo entram na fila.
  if (!vacancy || vacancy.status !== 'approved') return { ok: false, queued: 0 };

  // Prestadores que tenham a profissão da vaga (podem ter várias em user_professions).
  const providers = await db.prepare(`
    SELECT u.id
    FROM users u
    JOIN user_professions up ON up.user_id = u.id AND up.profession_id = ?
    WHERE u.is_provider = 1
      AND u.is_available = 1
      AND u.id != ?
      AND u.id NOT IN (SELECT provider_id FROM applications WHERE vacancy_id = ?)
    ORDER BY (
      SELECT COUNT(*) FROM outreach_queue q WHERE q.provider_id = u.id AND q.status = 'sent'
    ) ASC, u.id ASC
  `).all(vacancy.profession_id, vacancy.seeker_id, vacancyId);

  let queued = 0;
  for (const p of providers) {
    const r = await db.prepare(`
      INSERT OR IGNORE INTO outreach_queue (vacancy_id, provider_id, status)
      VALUES (?, ?, 'pending')
    `).run(vacancyId, p.id);
    queued += r.changes;
  }
  return { ok: true, queued };
}

/**
 * Processa a fila: envia (no máximo) `limit` convites pendentes, na ordem da fila.
 * Pula automaticamente quem já se candidatou, está trabalhando ou cuja vaga fechou.
 */
async function processQueue(limit = 10) {
  // Antes de enviar convites: expira vagas vencidas e limpa mensagens antigas.
  await expireVacancies();
  await purgeOldMessages();
  const pending = await db.prepare(`
    SELECT q.id, q.vacancy_id, q.provider_id, v.title AS vacancy_title, v.seeker_id AS vacancy_seeker_id,
           v.status AS vacancy_status, u.name AS provider_name
    FROM outreach_queue q
    JOIN vacancies v ON v.id = q.vacancy_id
    JOIN users u ON u.id = q.provider_id
    WHERE q.status = 'pending'
    ORDER BY q.created_at ASC, q.id ASC
    LIMIT ?
  `).all(limit);

  let sent = 0;
  let skipped = 0;

  for (const item of pending) {
    const provider = await db.prepare('SELECT * FROM users WHERE id = ?').get(item.provider_id);
    const seeker = await db.prepare('SELECT * FROM users WHERE id = ?').get(item.vacancy_seeker_id);
    const alreadyApplied = await db
      .prepare('SELECT id FROM applications WHERE provider_id = ? AND vacancy_id = ?')
      .get(item.provider_id, item.vacancy_id);

    const canSend =
      provider && seeker &&
      provider.is_available === 1 &&
      item.vacancy_status === 'approved' &&
      !alreadyApplied;

    if (canSend) {
      // Reserva atômica antes de enviar: evita convite duplicado se dois
      // processos (ou duas funções na Vercel) processarem a fila ao mesmo tempo.
      const claim = await db.prepare(
        "UPDATE outreach_queue SET status = 'sent', processed_at = datetime('now') WHERE id = ? AND status = 'pending'"
      ).run(item.id);
      if (!claim.changes) continue;

      await db.prepare(`
        INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
        VALUES (?, ?, ?, 'invitation', ?)
      `).run(item.vacancy_seeker_id, item.provider_id, item.vacancy_id,
        `Vaga para você: "${item.vacancy_title}". Abra o painel e se candidate — quem responde primeiro tem prioridade.`);
      sent++;
    } else {
      const skip = await db.prepare(
        "UPDATE outreach_queue SET status = 'skipped', processed_at = datetime('now') WHERE id = ? AND status = 'pending'"
      ).run(item.id);
      if (skip.changes) skipped++;
    }
  }

  const remaining = (await db.prepare("SELECT COUNT(*) AS c FROM outreach_queue WHERE status = 'pending'").get()).c;
  return { ok: true, sent, skipped, remaining };
}

async function queueStats() {
  const row = await db.prepare(`
    SELECT
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
      SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) AS sent,
      SUM(CASE WHEN status = 'skipped' THEN 1 ELSE 0 END) AS skipped
    FROM outreach_queue
  `).get();
  return { pending: row.pending || 0, sent: row.sent || 0, skipped: row.skipped || 0 };
}

async function listRecentQueue(limit = 30) {
  return db.prepare(`
    SELECT q.*, u.name AS provider_name, v.title AS vacancy_title, p.name AS profession_name
    FROM outreach_queue q
    JOIN users u ON u.id = q.provider_id
    JOIN vacancies v ON v.id = q.vacancy_id
    JOIN professions p ON p.id = v.profession_id
    ORDER BY q.created_at DESC, q.id DESC
    LIMIT ?
  `).all(limit);
}

module.exports = { enqueueForVacancy, processQueue, queueStats, listRecentQueue };
