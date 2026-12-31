// Validade das publicações: vagas aprovadas ficam visíveis por até 7 dias.
// Depois disso expiram; se o contratante não conseguiu profissional, precisa refazer a solicitação.
const { db } = require('../db');

const VACANCY_TTL_DAYS = 7;

function sqlDate(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/** Data/hora UTC (formato aceito por SQLite e Postgres) daqui a N dias. */
function expiryFromNow(days = VACANCY_TTL_DAYS) {
  return sqlDate(Date.now() + days * 24 * 60 * 60 * 1000);
}

/**
 * Expira vagas aprovadas cujo prazo de 7 dias venceu:
 * - status -> 'expired' (somem da home, da lista pública e das candidaturas);
 * - convites ainda na fila são pulados;
 * - candidaturas pendentes recebem resposta de encerramento;
 * - o contratante recebe uma mensagem para refazer a solicitação.
 * Idempotente e seguro sob concorrência (UPDATE condicional evita duplicar avisos).
 */
async function expireVacancies() {
  const expired = await db.prepare(`
    SELECT id, seeker_id, title FROM vacancies
    WHERE status = 'approved' AND expires_at IS NOT NULL AND expires_at <= datetime('now')
  `).all();
  if (!expired.length) return { expired: 0 };

  let count = 0;
  for (const v of expired) {
    const upd = await db.prepare(
      "UPDATE vacancies SET status = 'expired' WHERE id = ? AND status = 'approved'"
    ).run(v.id);
    if (!upd.changes) continue;
    count++;

    // Restante da fila de convites desta vaga não é mais enviado.
    await db.prepare(
      "UPDATE outreach_queue SET status = 'skipped', processed_at = datetime('now') WHERE vacancy_id = ? AND status = 'pending'"
    ).run(v.id);

    // Avisa o contratante para refazer a solicitação.
    await db.prepare(`
      INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
      VALUES (?, ?, ?, 'expired', ?)
    `).run(v.seeker_id, v.seeker_id, v.id,
      `Sua vaga "${v.title}" expirou após ${VACANCY_TTL_DAYS} dias sem contratação. Se ainda precisa de um profissional, refaça a solicitação publicando uma nova vaga no painel.`);

    // Candidaturas que estavam aguardando resposta são encerradas.
    const pendingApps = await db.prepare(
      "SELECT id, provider_id FROM applications WHERE vacancy_id = ? AND status = 'pending'"
    ).all(v.id);
    for (const a of pendingApps) {
      const rej = await db.prepare(
        "UPDATE applications SET status = 'rejected', decided_at = datetime('now') WHERE id = ? AND status = 'pending'"
      ).run(a.id);
      if (!rej.changes) continue;
      await db.prepare(`
        INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
        VALUES (?, ?, NULL, 'rejected', ?)
      `).run(v.seeker_id, a.provider_id,
        `A vaga "${v.title}" expirou após ${VACANCY_TTL_DAYS} dias sem contratação. Sua candidatura foi encerrada — você pode se candidatar a outras vagas.`);
    }
  }
  return { expired: count };
}

module.exports = { VACANCY_TTL_DAYS, expiryFromNow, expireVacancies };
