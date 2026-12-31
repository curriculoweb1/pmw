// Store PostgreSQL (produção — ex.: Neon grátis na Vercel).
// Mantém a mesma API do better-sqlite3 (prepare().get/all/run) traduzindo o SQL.
const { Pool } = require('pg');
const { professions } = require('../data/professions');

/** Traduz o dialeto SQLite usado no projeto para Postgres. */
function translateSqlToPg(sql) {
  let s = sql;
  if (/insert\s+or\s+ignore/i.test(s)) {
    s = s.replace(/insert\s+or\s+ignore/i, 'INSERT');
    s = s.trimEnd().replace(/;$/, '') + ' ON CONFLICT DO NOTHING';
  }
  s = s.replace(/datetime\('now'\)/gi, 'now()');
  s = s.replace(/\s+COLLATE\s+NOCASE/gi, '');
  // Postgres devolve BIGINT/NUMERIC como texto: fazemos cast para número no SQL.
  s = s.replace(/\bCOUNT\(\s*\*\s*\)/gi, 'COUNT(*)::int');
  s = s.replace(/\bAVG\(([^()]*)\)/gi, 'AVG($1)::float');
  s = s.replace(/\bSUM\(([^()]*)\)/gi, 'SUM($1)::int');
  // Placeholders ? -> $1, $2, ...
  let i = 0;
  s = s.replace(/\?/g, () => `$${++i}`);
  return s;
}

function fmtDate(d) {
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000)
    .toISOString().slice(0, 19).replace('T', ' ');
}

const DDL = `
  CREATE TABLE IF NOT EXISTS professions (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL UNIQUE,
    category TEXT NOT NULL,
    category_order INTEGER NOT NULL DEFAULT 999
  );
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    phone TEXT NOT NULL UNIQUE,
    photo TEXT,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    is_provider INTEGER NOT NULL DEFAULT 0,
    is_seeker INTEGER NOT NULL DEFAULT 0,
    is_store INTEGER NOT NULL DEFAULT 0,
    profession_id INTEGER REFERENCES professions(id),
    is_available INTEGER NOT NULL DEFAULT 1,
    about TEXT DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    neighborhood TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS user_professions (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    profession_id INTEGER NOT NULL REFERENCES professions(id),
    PRIMARY KEY (user_id, profession_id)
  );
  CREATE INDEX IF NOT EXISTS idx_user_professions_prof ON user_professions(profession_id);
  CREATE TABLE IF NOT EXISTS vacancies (
    id SERIAL PRIMARY KEY,
    seeker_id INTEGER NOT NULL REFERENCES users(id),
    profession_id INTEGER NOT NULL REFERENCES professions(id),
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    rejection_reason TEXT DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    decided_at TIMESTAMP,
    expires_at TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_vacancies_status ON vacancies(status);
  CREATE TABLE IF NOT EXISTS applications (
    id SERIAL PRIMARY KEY,
    vacancy_id INTEGER NOT NULL REFERENCES vacancies(id),
    provider_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    decided_at TIMESTAMP,
    UNIQUE(vacancy_id, provider_id)
  );
  CREATE TABLE IF NOT EXISTS reviews (
    id SERIAL PRIMARY KEY,
    vacancy_id INTEGER REFERENCES vacancies(id),
    reviewer_id INTEGER NOT NULL REFERENCES users(id),
    reviewee_id INTEGER NOT NULL REFERENCES users(id),
    rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
    comment TEXT DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    UNIQUE(vacancy_id, reviewer_id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id SERIAL PRIMARY KEY,
    sender_id INTEGER NOT NULL REFERENCES users(id),
    receiver_id INTEGER NOT NULL REFERENCES users(id),
    vacancy_id INTEGER REFERENCES vacancies(id),
    type TEXT NOT NULL DEFAULT 'general',
    body TEXT NOT NULL,
    read_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
  CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
  CREATE TABLE IF NOT EXISTS outreach_queue (
    id SERIAL PRIMARY KEY,
    vacancy_id INTEGER NOT NULL REFERENCES vacancies(id),
    provider_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    processed_at TIMESTAMP,
    UNIQUE(vacancy_id, provider_id)
  );
  CREATE TABLE IF NOT EXISTS photos (
    id SERIAL PRIMARY KEY,
    mime TEXT NOT NULL,
    data BYTEA NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS stores (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL DEFAULT '',
    sells TEXT NOT NULL DEFAULT '',
    address TEXT NOT NULL DEFAULT '',
    neighborhood TEXT NOT NULL DEFAULT '',
    city TEXT NOT NULL DEFAULT '',
    photo_url TEXT,
    status TEXT NOT NULL DEFAULT 'pending',
    rejection_reason TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMP NOT NULL DEFAULT now(),
    decided_at TIMESTAMP
  );
  CREATE INDEX IF NOT EXISTS idx_stores_status ON stores(status);
  CREATE TABLE IF NOT EXISTS store_products (
    id SERIAL PRIMARY KEY,
    store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    price DOUBLE PRECISION NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    photo_url TEXT,
    created_at TIMESTAMP NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id);
`;

function createStore() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL não definida para o store Postgres.');
  const isLocal = /localhost|127\.0\.0\.1/.test(url);
  const pool = new Pool({
    connectionString: url,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 5,
  });

  const mapRows = (rows) => rows.map((row) => {
    for (const k of Object.keys(row)) {
      if (row[k] instanceof Date) row[k] = fmtDate(row[k]);
    }
    return row;
  });

  const exec = (sql, params = []) => pool.query(translateSqlToPg(sql), params);

  async function migrate() {
    await pool.query(DDL);
    // Migração para bancos já existentes: validade de 7 dias das vagas e índices de limpeza.
    await pool.query(`
      ALTER TABLE users ADD COLUMN IF NOT EXISTS is_store INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE users ADD COLUMN IF NOT EXISTS address TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS neighborhood TEXT NOT NULL DEFAULT '';
      ALTER TABLE users ADD COLUMN IF NOT EXISTS city TEXT NOT NULL DEFAULT '';
      ALTER TABLE stores ADD COLUMN IF NOT EXISTS photo_url TEXT;
      ALTER TABLE store_products ADD COLUMN IF NOT EXISTS photo_url TEXT;
      ALTER TABLE vacancies ADD COLUMN IF NOT EXISTS expires_at TIMESTAMP;
      CREATE INDEX IF NOT EXISTS idx_vacancies_expires ON vacancies(expires_at);
      CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
      UPDATE vacancies
      SET expires_at = COALESCE(decided_at, created_at) + INTERVAL '7 days'
      WHERE expires_at IS NULL AND status IN ('approved', 'filled');
      INSERT INTO user_professions (user_id, profession_id)
      SELECT id, profession_id FROM users WHERE is_provider = 1 AND profession_id IS NOT NULL
      ON CONFLICT DO NOTHING;
    `);
    const { rows } = await pool.query('SELECT COUNT(*)::int AS c FROM professions');
    if (rows[0].c === 0) {
      const { CATEGORIES } = require('../data/professions');
      const order = new Map(CATEGORIES.map((c, i) => [c.name, i]));
      // Insere as 330 profissões em uma única query (rápido e seguro em cold start).
      const values = [];
      const params = [];
      professions.forEach((p, idx) => {
        values.push(`($${idx * 3 + 1}, $${idx * 3 + 2}, $${idx * 3 + 3})`);
        params.push(p.name, p.category, order.get(p.category) ?? 999);
      });
      await pool.query(
        `INSERT INTO professions (name, category, category_order) VALUES ${values.join(', ')} ON CONFLICT (name) DO NOTHING`,
        params,
      );
    }
  }

  const store = {
    kind: 'postgres',
    exec,
    close: () => pool.end(),
    transaction(fn) {
      // Transações simples: as gravações usam idempotência (ON CONFLICT/estados).
      return fn();
    },
    prepare(sql) {
      const translated = translateSqlToPg(sql);
      const isInsert = /^\s*INSERT\b/i.test(translated);
      // `user_professions` tem chave composta (user_id, profession_id) e não tem
      // coluna `id`: não pode receber o RETURNING id automático dos INSERTs.
      const insertTable = (translated.match(/^\s*INSERT\s+INTO\s+([a-z_][a-z0-9_]*)/i) || [])[1] || '';
      const canReturnId = insertTable !== 'user_professions';
      return {
        async get(...args) {
          const r = await pool.query(translated, args);
          return mapRows(r.rows)[0];
        },
        async all(...args) {
          const r = await pool.query(translated, args);
          return mapRows(r.rows);
        },
        async run(...args) {
          const q = isInsert && canReturnId && !/RETURNING/i.test(translated)
            ? translated + ' RETURNING id'
            : translated;
          const r = await pool.query(q, args);
          return { changes: r.rowCount, lastInsertRowid: r.rows[0] ? r.rows[0].id : undefined };
        },
      };
    },
  };

  return { db: store, ready: migrate(), pool };
}

module.exports = { createStore, translateSqlToPg };
