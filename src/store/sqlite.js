// Store SQLite (local e testes) — usa o módulo nativo `node:sqlite`
// (sem dependências nativas compiladas; funciona em Node >= 22.5).
const path = require('path');
const fs = require('fs');
const { DatabaseSync } = require('node:sqlite');
const { professions } = require('../data/professions');

function createStore() {
  const DATA_DIR = process.env.PMW_DATA_DIR || path.join(__dirname, '..', '..', 'data');
  const DB_FILE = process.env.PMW_DB_FILE || path.join(DATA_DIR, 'pmwvagas.db');
  fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });

  const db = new DatabaseSync(DB_FILE);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS professions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      category_order INTEGER NOT NULL DEFAULT 999
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT NOT NULL UNIQUE,
      photo TEXT,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'user',
      is_provider INTEGER NOT NULL DEFAULT 0,
      is_seeker INTEGER NOT NULL DEFAULT 0,
      profession_id INTEGER REFERENCES professions(id),
      is_available INTEGER NOT NULL DEFAULT 1,
      about TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS user_professions (
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      profession_id INTEGER NOT NULL REFERENCES professions(id),
      PRIMARY KEY (user_id, profession_id)
    );
    CREATE INDEX IF NOT EXISTS idx_user_professions_prof ON user_professions(profession_id);
    CREATE TABLE IF NOT EXISTS vacancies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      seeker_id INTEGER NOT NULL REFERENCES users(id),
      profession_id INTEGER NOT NULL REFERENCES professions(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      rejection_reason TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT,
      expires_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_vacancies_status ON vacancies(status);
    CREATE TABLE IF NOT EXISTS applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vacancy_id INTEGER NOT NULL REFERENCES vacancies(id),
      provider_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT,
      UNIQUE(vacancy_id, provider_id)
    );
    CREATE TABLE IF NOT EXISTS reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vacancy_id INTEGER REFERENCES vacancies(id),
      reviewer_id INTEGER NOT NULL REFERENCES users(id),
      reviewee_id INTEGER NOT NULL REFERENCES users(id),
      rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
      comment TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(vacancy_id, reviewer_id)
    );
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      receiver_id INTEGER NOT NULL REFERENCES users(id),
      vacancy_id INTEGER REFERENCES vacancies(id),
      type TEXT NOT NULL DEFAULT 'general',
      body TEXT NOT NULL,
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_messages_receiver ON messages(receiver_id);
    CREATE INDEX IF NOT EXISTS idx_messages_created ON messages(created_at);
    CREATE TABLE IF NOT EXISTS outreach_queue (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vacancy_id INTEGER NOT NULL REFERENCES vacancies(id),
      provider_id INTEGER NOT NULL REFERENCES users(id),
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      processed_at TEXT,
      UNIQUE(vacancy_id, provider_id)
    );
    CREATE TABLE IF NOT EXISTS photos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      mime TEXT NOT NULL,
      data BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE IF NOT EXISTS stores (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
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
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      decided_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_stores_status ON stores(status);
    CREATE TABLE IF NOT EXISTS store_products (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      store_id INTEGER NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      price REAL NOT NULL DEFAULT 0,
      stock INTEGER NOT NULL DEFAULT 0,
      photo_url TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id);
  `);

  // Migração: contas já existentes podem ser lojas (perfil exclusivo) e
  // usuários podem informar o próprio bairro para priorizar lojas da região.
  const userCols = db.prepare('PRAGMA table_info(users)').all();
  if (!userCols.some((c) => c.name === 'is_store')) {
    db.exec('ALTER TABLE users ADD COLUMN is_store INTEGER NOT NULL DEFAULT 0');
  }
  if (!userCols.some((c) => c.name === 'address')) {
    db.exec("ALTER TABLE users ADD COLUMN address TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'neighborhood')) {
    db.exec("ALTER TABLE users ADD COLUMN neighborhood TEXT NOT NULL DEFAULT ''");
  }
  if (!userCols.some((c) => c.name === 'city')) {
    db.exec("ALTER TABLE users ADD COLUMN city TEXT NOT NULL DEFAULT ''");
  }

  // Migração: fotos das lojas e dos produtos (guardadas na tabela photos).
  const storeCols = db.prepare('PRAGMA table_info(stores)').all();
  if (!storeCols.some((c) => c.name === 'photo_url')) {
    db.exec('ALTER TABLE stores ADD COLUMN photo_url TEXT');
  }
  const productCols = db.prepare('PRAGMA table_info(store_products)').all();
  if (!productCols.some((c) => c.name === 'photo_url')) {
    db.exec('ALTER TABLE store_products ADD COLUMN photo_url TEXT');
  }

  // Migração para bancos locais já existentes: coluna de validade da vaga (7 dias).
  const vacancyCols = db.prepare('PRAGMA table_info(vacancies)').all();
  if (!vacancyCols.some((c) => c.name === 'expires_at')) {
    db.exec('ALTER TABLE vacancies ADD COLUMN expires_at TEXT');
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_vacancies_expires ON vacancies(expires_at)');
  // Migração: prestadores antigos (1 profissão em users.profession_id) passam a ter
  // o vínculo em user_professions, que permite várias profissões por prestador.
  db.exec(`
    INSERT OR IGNORE INTO user_professions (user_id, profession_id)
    SELECT id, profession_id FROM users WHERE is_provider = 1 AND profession_id IS NOT NULL
  `);
  // Vagas já publicadas antes da regra ganham prazo de 7 dias a partir da decisão/criação.
  const legacyVacancies = db.prepare(
    "SELECT id, created_at, decided_at FROM vacancies WHERE expires_at IS NULL AND status IN ('approved','filled')"
  ).all();
  if (legacyVacancies.length) {
    const upd = db.prepare('UPDATE vacancies SET expires_at = ? WHERE id = ?');
    for (const v of legacyVacancies) {
      const base = new Date(String(v.decided_at || v.created_at).replace(' ', 'T') + 'Z');
      if (Number.isNaN(base.getTime())) continue;
      upd.run(new Date(base.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', ' '), v.id);
    }
  }

  if (db.prepare('SELECT COUNT(*) AS c FROM professions').get().c === 0) {
    const { CATEGORIES } = require('../data/professions');
    const order = new Map(CATEGORIES.map((c, i) => [c.name, i]));
    const insert = db.prepare('INSERT OR IGNORE INTO professions (name, category, category_order) VALUES (?, ?, ?)');
    db.exec('BEGIN');
    try {
      for (const p of professions) insert.run(p.name, p.category, order.get(p.category) ?? 999);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  }

  return { db, DB_FILE };
}

module.exports = { createStore };
