// Mensagens: limpeza automática (duram menos de 3 dias) e paginação.
// A visualização é sempre das mais novas para as mais antigas.
const { db } = require('../db');

const MESSAGE_TTL_DAYS = 3;
const MESSAGE_TTL_MS = MESSAGE_TTL_DAYS * 24 * 60 * 60 * 1000;

function sqlDate(ms) {
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
}

/**
 * Exclui automaticamente as mensagens com 3 dias ou mais.
 * Chamada a cada requisição (antes de contar não lidas) e no processamento periódico.
 */
async function purgeOldMessages() {
  const cutoff = sqlDate(Date.now() - MESSAGE_TTL_MS);
  const r = await db.prepare('DELETE FROM messages WHERE created_at <= ?').run(cutoff);
  return { deleted: r.changes || 0 };
}

/** Normaliza a página pedida (>= 1 e <= total de páginas). */
function clampPage(rawPage, perPage, totalItems) {
  const totalPages = Math.max(1, Math.ceil(totalItems / perPage));
  const n = parseInt(rawPage, 10);
  const current = Math.min(Math.max(Number.isFinite(n) ? n : 1, 1), totalPages);
  return { current, total: totalPages, offset: (current - 1) * perPage, perPage };
}

module.exports = { MESSAGE_TTL_DAYS, purgeOldMessages, clampPage };
