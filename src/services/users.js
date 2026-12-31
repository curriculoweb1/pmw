const { db } = require('../db');

async function deleteUserById(userId, actingAdminId) {
  const id = Number(userId);
  if (!Number.isInteger(id) || id <= 0) return { ok: false, error: 'Usuário inválido.' };
  if (id === Number(actingAdminId)) {
    return { ok: false, error: 'Você não pode excluir a própria conta de administrador por aqui.' };
  }

  const user = await db.prepare('SELECT id, photo FROM users WHERE id = ?').get(id);
  if (!user) return { ok: false, error: 'Usuário não encontrado.' };

  // Remove vagas do usuário (com limpeza de dependências, como na exclusão de vaga).
  const vacancies = await db.prepare('SELECT id FROM vacancies WHERE seeker_id = ?').all(id);
  for (const v of vacancies) {
    await db.prepare('UPDATE messages SET vacancy_id = NULL WHERE vacancy_id = ?').run(v.id);
    await db.prepare('UPDATE reviews SET vacancy_id = NULL WHERE vacancy_id = ?').run(v.id);
    await db.prepare('DELETE FROM applications WHERE vacancy_id = ?').run(v.id);
    await db.prepare('DELETE FROM outreach_queue WHERE vacancy_id = ?').run(v.id);
    await db.prepare('DELETE FROM vacancies WHERE id = ?').run(v.id);
  }

  // Remove vínculos do usuário como prestador/candidato/avaliador/remetente.
  await db.prepare('DELETE FROM outreach_queue WHERE provider_id = ?').run(id);
  await db.prepare('DELETE FROM applications WHERE provider_id = ?').run(id);
  await db.prepare('UPDATE reviews SET vacancy_id = NULL WHERE reviewer_id = ? OR reviewee_id = ?').run(id, id);
  await db.prepare('DELETE FROM reviews WHERE reviewer_id = ? OR reviewee_id = ?').run(id, id);
  await db.prepare('DELETE FROM messages WHERE sender_id = ? OR receiver_id = ?').run(id, id);
  await db.prepare('DELETE FROM user_professions WHERE user_id = ?').run(id);
  // Loja e todos os seus produtos (ON DELETE CASCADE em store_products).
  await db.prepare('DELETE FROM stores WHERE user_id = ?').run(id);

  // Remove foto armazenada no banco (quando for foto interna /fotos/:id).
  const photoId = String(user.photo || '').match(/^\/fotos\/(\d+)$/);
  if (photoId) {
    await db.prepare('DELETE FROM photos WHERE id = ?').run(Number(photoId[1]));
  }

  const del = await db.prepare('DELETE FROM users WHERE id = ?').run(id);
  return { ok: del.changes > 0, error: del.changes > 0 ? null : 'Não foi possível excluir o usuário.' };
}

module.exports = { deleteUserById };
