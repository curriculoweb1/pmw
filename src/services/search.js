// Busca de profissional por nome ou telefone (para quem procura um profissional).
const { onlyDigits } = require('../utils/phone');
const { getSearchableProviders } = require('./ranking');

async function searchProviders(query) {
  const q = String(query || '').trim();
  if (!q) return [];

  const all = await getSearchableProviders();
  const digits = onlyDigits(q);
  if (digits.length >= 6) {
    // Busca por telefone (parcial, só dígitos).
    return all.filter((u) => onlyDigits(u.phone).includes(digits));
  }
  // Busca por nome.
  const needle = q.toLowerCase().replace(/[%_]/g, '');
  return all.filter((u) => u.name.toLowerCase().includes(needle));
}

module.exports = { searchProviders };
