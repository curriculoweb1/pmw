// Ranking de prestadores: quanto melhor avaliado, mais acima aparece.
// Um prestador pode ter várias profissões (tabela user_professions): ele aparece
// na lista de cada uma delas, com a mesma nota.
const { db } = require('../db');

const RANK_SQL = `
  SELECT
    u.id, u.name, u.phone, u.photo, u.is_available, u.about, u.created_at,
    u.address, u.neighborhood, u.city,
    up.profession_id, p.name AS profession_name, p.category AS profession_category,
    COALESCE(r.avg_rating, 0)   AS avg_rating,
    COALESCE(r.review_count, 0) AS review_count,
    COALESCE(j.jobs_done, 0)    AS jobs_done
  FROM users u
  JOIN user_professions up ON up.user_id = u.id
  JOIN professions p ON p.id = up.profession_id
  LEFT JOIN (
    SELECT reviewee_id, AVG(rating) AS avg_rating, COUNT(*) AS review_count
    FROM reviews GROUP BY reviewee_id
  ) r ON r.reviewee_id = u.id
  LEFT JOIN (
    SELECT provider_id, COUNT(*) AS jobs_done
    FROM applications WHERE status IN ('accepted','completed') GROUP BY provider_id
  ) j ON j.provider_id = u.id
  WHERE u.is_provider = 1
`;

/**
 * Lista ranqueada de prestadores (uma linha por prestador + profissão).
 * @param {number|null} professionId  filtra por profissão (opcional)
 * @param {object}      opts          { limit }
 * Ordem: média de avaliações desc → nº de avaliações desc → nº de trabalhos desc → nome
 */
async function getRankedProviders(professionId = null, opts = {}) {
  const params = [];
  let sql = RANK_SQL;
  if (professionId) {
    sql += ' AND up.profession_id = ?';
    params.push(professionId);
  }
  sql += ' ORDER BY avg_rating DESC, review_count DESC, jobs_done DESC, u.name COLLATE NOCASE ASC';
  if (opts.limit) {
    sql += ' LIMIT ?';
    params.push(opts.limit);
  }
  return db.prepare(sql).all(...params);
}

/** Ranking agrupado por categoria → profissão (para a página de prestadores). */
async function getProvidersGroupedByProfession() {
  const all = await getRankedProviders();
  const byCategory = new Map();
  for (const prov of all) {
    if (!byCategory.has(prov.profession_category)) {
      byCategory.set(prov.profession_category, new Map());
    }
    const byProfession = byCategory.get(prov.profession_category);
    if (!byProfession.has(prov.profession_id)) {
      byProfession.set(prov.profession_id, { profession_name: prov.profession_name, providers: [] });
    }
    byProfession.get(prov.profession_id).providers.push(prov);
  }
  return [...byCategory.entries()].map(([category, professionsMap]) => ({
    category,
    professions: [...professionsMap.values()],
  }));
}

/**
 * Prestadores únicos (sem repetir quem tem várias profissões) para a busca.
 * Cada item traz `professions` (lista) e `profession_name` com todos os nomes juntos.
 */
async function getSearchableProviders() {
  const rows = await getRankedProviders();
  const byId = new Map();
  for (const row of rows) {
    if (!byId.has(row.id)) {
      byId.set(row.id, { ...row, professions: [], profession_names: [] });
    }
    const item = byId.get(row.id);
    item.professions.push({ id: row.profession_id, name: row.profession_name, category: row.profession_category });
    item.profession_names.push(row.profession_name);
  }
  return [...byId.values()].map((item) => ({
    ...item,
    profession_name: item.profession_names.join(' · '),
  }));
}

async function getProviderById(id) {
  const rows = await db.prepare(`${RANK_SQL} AND u.id = ?`).all(id);
  return rows[0] || null;
}

module.exports = { getRankedProviders, getProvidersGroupedByProfession, getSearchableProviders, getProviderById };
