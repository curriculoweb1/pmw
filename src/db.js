// Seletor de banco:
//  - DATABASE_URL definida  -> PostgreSQL (produção, ex.: Neon grátis na Vercel)
//  - sem DATABASE_URL       -> SQLite embutido (local e testes)
// A API é a mesma nos dois (prepare().get/all/run) — chamadas são async/await.
const { professions } = require('./data/professions');

let db, DB_FILE = null, DB_KIND, ready = null, pgPool = null;

if (process.env.DATABASE_URL) {
  const { createStore } = require('./store/postgres');
  const store = createStore();
  db = store.db;
  ready = store.ready;
  pgPool = store.pool;
  DB_KIND = 'postgres';
} else {
  const { createStore } = require('./store/sqlite');
  const store = createStore();
  db = store.db;
  DB_FILE = store.DB_FILE;
  DB_KIND = 'sqlite';
}

async function getProfessions() {
  return db.prepare(`
    SELECT p.*, (
      SELECT COUNT(*) FROM user_professions up
      JOIN users u ON u.id = up.user_id
      WHERE up.profession_id = p.id AND u.is_provider = 1
    ) AS providers_count
    FROM professions p
    ORDER BY p.category_order, p.name COLLATE NOCASE
  `).all();
}

async function findProfessionByName(name) {
  return db.prepare('SELECT * FROM professions WHERE name = ? COLLATE NOCASE').get(name);
}

/** Busca profissões por uma lista de ids (ignora ids repetidos/inválidos). */
async function getProfessionsByIds(ids) {
  const unique = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!unique.length) return [];
  const placeholders = unique.map(() => '?').join(', ');
  return db.prepare(`
    SELECT * FROM professions WHERE id IN (${placeholders})
    ORDER BY category_order, name COLLATE NOCASE
  `).all(...unique);
}

/** Ids das profissões de um prestador (tabela user_professions). */
async function getUserProfessionIds(userId) {
  const rows = await db.prepare(
    'SELECT profession_id FROM user_professions WHERE user_id = ? ORDER BY profession_id'
  ).all(userId);
  return rows.map((r) => r.profession_id);
}

/**
 * Define as profissões de um prestador (pode ter quantas quiser).
 * Atualiza também users.profession_id com a primeira da lista (profissão principal).
 */
async function setUserProfessions(userId, ids) {
  const unique = [...new Set((ids || []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  await db.prepare('DELETE FROM user_professions WHERE user_id = ?').run(userId);
  for (const professionId of unique) {
    await db.prepare('INSERT OR IGNORE INTO user_professions (user_id, profession_id) VALUES (?, ?)')
      .run(userId, professionId);
  }
  await db.prepare('UPDATE users SET profession_id = ? WHERE id = ?').run(unique[0] ?? null, userId);
  return unique;
}

module.exports = {
  db,
  DB_FILE,
  DB_KIND,
  pgPool,
  ready,
  professions,
  getProfessions,
  getProfessionsByIds,
  getUserProfessionIds,
  setUserProfessions,
  findProfessionByName,
};
