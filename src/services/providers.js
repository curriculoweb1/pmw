// Ações diretas sobre profissionais cadastrados:
// - Contratar: somente profissionais disponíveis; marca como "trabalhando" e
//   envia o contato do contratante pelo painel de mensagens.
// - Avaliar: somente usuários cadastrados/logados podem avaliar profissionais
//   cadastrados; a nota entra no ranking (tabela reviews) e o profissional é avisado.
const { db } = require('../db');
const { formatPhone } = require('../utils/phone');

async function hireProvider(user, providerId) {
  const provider = await db.prepare('SELECT * FROM users WHERE id = ?').get(providerId);
  if (!provider || provider.is_provider !== 1) {
    return { ok: false, error: 'Profissional não encontrado.' };
  }
  if (provider.id === user.id) {
    return { ok: false, error: 'Você não pode contratar a si mesmo.' };
  }
  if (provider.is_available !== 1) {
    return { ok: false, error: 'Este profissional está marcado como "trabalhando" e não está disponível para contratação.' };
  }

  // Reserva atômica: evita duas contratações simultâneas para o mesmo profissional.
  const claim = await db.prepare(
    'UPDATE users SET is_available = 0 WHERE id = ? AND is_provider = 1 AND is_available = 1'
  ).run(provider.id);
  if (!claim.changes) {
    return { ok: false, error: 'Este profissional não está mais disponível. Escolha outro profissional disponível.' };
  }

  await db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
    VALUES (?, ?, NULL, 'hire', ?)
  `).run(user.id, provider.id,
    `${user.name} contratou você! Fale com ${user.name} pelo telefone ${formatPhone(user.phone)} para combinar o serviço.`);

  return { ok: true };
}

async function rateProvider(user, providerId, rating) {
  const provider = await db.prepare('SELECT * FROM users WHERE id = ?').get(providerId);
  if (!provider || provider.is_provider !== 1) {
    return { ok: false, error: 'Só é possível avaliar profissionais cadastrados na plataforma.' };
  }
  if (provider.id === user.id) {
    return { ok: false, error: 'Você não pode avaliar a si mesmo.' };
  }

  const rate = Number(rating);
  if (!Number.isInteger(rate) || rate < 1 || rate > 5) {
    return { ok: false, error: 'Escolha uma nota de 1 a 5 estrelas.' };
  }
  const existing = await db.prepare(
    'SELECT id FROM reviews WHERE reviewer_id = ? AND reviewee_id = ? AND vacancy_id IS NULL'
  ).get(user.id, provider.id);
  if (existing) {
    return { ok: false, error: 'Você já avaliou este profissional.' };
  }

  await db.prepare(`
    INSERT INTO reviews (vacancy_id, reviewer_id, reviewee_id, rating, comment)
    VALUES (NULL, ?, ?, ?, '')
  `).run(user.id, provider.id, rate);

  await db.prepare(`
    INSERT INTO messages (sender_id, receiver_id, vacancy_id, type, body)
    VALUES (?, ?, NULL, 'review', ?)
  `).run(user.id, provider.id,
    `${user.name} avaliou você com ${rate} estrela${rate > 1 ? 's' : ''}. Sua nota já conta no ranking da lista de profissionais.`);

  return { ok: true };
}

module.exports = { hireProvider, rateProvider };
