// Seleção de profissões dos prestadores: podem adicionar quantas quiserem.
// Aceita tanto `profession_ids` (repetido/array) quanto `profession_id` (legado).
const { getProfessionsByIds } = require('../db');

/** Extrai a lista de ids de profissões do corpo da requisição (sem repetidos). */
function parseProfessionIds(body) {
  const source = body || {};
  let raw = source.profession_ids;
  if (raw === undefined || raw === null || raw === '') raw = source.profession_id;
  if (raw === undefined || raw === null || raw === '') return [];

  const list = Array.isArray(raw) ? raw : [raw];
  const ids = [];
  for (const value of list) {
    if (value === undefined || value === null || value === '') continue;
    const n = Number(value);
    if (Number.isInteger(n) && n > 0 && !ids.includes(n)) ids.push(n);
  }
  return ids;
}

/**
 * Valida os ids enviados contra o banco.
 * Retorna { ids, validIds, professions, allValid } preservando a ordem escolhida.
 */
async function validateProfessions(body) {
  const ids = parseProfessionIds(body);
  if (!ids.length) return { ids: [], validIds: [], professions: [], allValid: true };

  const found = await getProfessionsByIds(ids);
  const byId = new Map(found.map((p) => [p.id, p]));
  const validIds = ids.filter((id) => byId.has(id));
  return {
    ids,
    validIds,
    professions: validIds.map((id) => byId.get(id)),
    allValid: validIds.length === ids.length,
  };
}

module.exports = { parseProfessionIds, validateProfessions };
