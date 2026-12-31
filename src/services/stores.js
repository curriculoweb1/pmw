// Serviços das lojas parceiras: cadastro, endereço/bairro, aprovação e produtos/estoque.
// Sem vendas ou pagamentos nesta etapa — apenas catálogo e controle de estoque.
const { db } = require('../db');

/** Normaliza texto para comparar bairros sem depender de acentos ou caixa. */
function normalizeText(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

/** Gera slug único a partir do nome da loja (para /lojas/:slug). */
function slugify(value) {
  return normalizeText(value).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);
}

async function uniqueSlug(name, excludeStoreId = null) {
  const base = slugify(name) || 'loja';
  let slug = base;
  let n = 2;
  for (;;) {
    const row = await db.prepare('SELECT id FROM stores WHERE slug = ?').get(slug);
    if (!row || row.id === excludeStoreId) return slug;
    slug = `${base}-${n++}`;
  }
}

/** Loja do usuário (ou null). */
async function getStoreByUser(userId) {
  return db.prepare('SELECT * FROM stores WHERE user_id = ?').get(userId) || null;
}

/** Loja pelo id (usado pelo painel de administração). */
async function getStoreById(storeId) {
  return db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId) || null;
}

/** Todas as lojas, com responsável e contagem de produtos (painel do administrador). */
async function listAllStores() {
  return db.prepare(`
    SELECT s.*, u.name AS owner_name, u.phone AS owner_phone,
      (SELECT COUNT(*) FROM store_products p WHERE p.store_id = s.id) AS product_count
    FROM stores s JOIN users u ON u.id = s.user_id
    ORDER BY CASE s.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, s.created_at DESC
  `).all();
}

/** Mantém bairro/cidade/endereço e o perfil de loja da conta sincronizados com a loja. */
async function syncStoreOwner(store) {
  await db.prepare('UPDATE users SET neighborhood = ?, city = ?, address = ?, is_store = 1 WHERE id = ?')
    .run(store.neighborhood, store.city, store.address, store.user_id);
}

/** Loja aprovada pelo slug (vitrine pública). */
async function getApprovedStoreBySlug(slug) {
  return db.prepare("SELECT * FROM stores WHERE slug = ? AND status = 'approved'").get(slug) || null;
}

async function listApprovedStores() {
  return db.prepare("SELECT * FROM stores WHERE status = 'approved' ORDER BY neighborhood COLLATE NOCASE, name COLLATE NOCASE").all();
}

/** Lista de bairros com lojas aprovadas (para o seletor da vitrine). */
async function listStoreLocations() {
  const rows = await listApprovedStores();
  const uniq = (field) => {
    const map = new Map();
    for (const s of rows) {
      const label = String(s[field] || '').trim();
      if (!label) continue;
      const key = normalizeText(label);
      if (!map.has(key)) map.set(key, label);
    }
    return [...map.values()].sort((a, b) => a.localeCompare(b, 'pt-BR'));
  };
  return { neighborhoods: uniq('neighborhood'), cities: uniq('city') };
}

async function listPendingStores() {
  return db.prepare(`
    SELECT s.*, u.name AS owner_name, u.phone AS owner_phone
    FROM stores s JOIN users u ON u.id = s.user_id
    WHERE s.status = 'pending'
    ORDER BY s.created_at ASC
  `).all();
}

async function listStoreProducts(storeId) {
  return db.prepare('SELECT * FROM store_products WHERE store_id = ? ORDER BY created_at DESC, id DESC').all(storeId);
}

/**
 * Classifica as lojas aprovadas por proximidade aproximada do endereço de referência:
 *  1) mesmo bairro (e mesma cidade, quando ambas informadas),
 *  2) mesma cidade, bairros diferentes (mais próximas em seguida),
 *  3) demais cidades/regiões.
 * Se o visitante não informar referência, devolve todas ordenadas por cidade/bairro/nome.
 */
function classifyStores(stores, reference = {}) {
  const refNeighborhood = normalizeText(reference.neighborhood || (typeof reference === 'string' ? reference : ''));
  const refCity = normalizeText(reference.city);
  const byPlace = (a, b) =>
    String(a.city || '').localeCompare(String(b.city || ''), 'pt-BR')
    || String(a.neighborhood || '').localeCompare(String(b.neighborhood || ''), 'pt-BR')
    || String(a.name || '').localeCompare(String(b.name || ''), 'pt-BR');
  const all = [...stores].sort(byPlace);

  const neighborhoods = [...new Set(all.map((s) => String(s.neighborhood || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  const cities = [...new Set(all.map((s) => String(s.city || '').trim()).filter(Boolean))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));

  if (!refNeighborhood && !refCity) {
    return {
      reference: { neighborhood: '', city: '' },
      hasLocal: false,
      localStores: [],
      nearStores: [],
      otherStores: all,
      neighborhoods,
      cities,
    };
  }

  const cityMatches = (s) => !refCity || !normalizeText(s.city) || normalizeText(s.city) === refCity;
  const sameNeighborhood = (s) =>
    cityMatches(s) && (!refNeighborhood || (!!normalizeText(s.neighborhood) && normalizeText(s.neighborhood) === refNeighborhood));
  const sameCityOnly = (s) =>
    !sameNeighborhood(s) && !!refCity && !!normalizeText(s.city) && normalizeText(s.city) === refCity;

  return {
    reference: {
      neighborhood: String(reference.neighborhood || '').trim(),
      city: String(reference.city || '').trim(),
    },
    hasLocal: all.some(sameNeighborhood),
    localStores: all.filter(sameNeighborhood),
    nearStores: all.filter(sameCityOnly),
    otherStores: all.filter((s) => !sameNeighborhood(s) && !sameCityOnly(s)),
    neighborhoods,
    cities,
  };
}

/** Valida os dados de endereço/identidade da loja. */
function parseStoreFields(body) {
  const name = String(body.name || '').trim().slice(0, 120);
  const description = String(body.description || '').trim().slice(0, 1500);
  const sells = String(body.sells || '').trim().slice(0, 500);
  const address = String(body.address || '').trim().slice(0, 300);
  const neighborhood = String(body.neighborhood || '').trim().slice(0, 120);
  const city = String(body.city || '').trim().slice(0, 120);
  const errors = [];
  if (name.length < 2) errors.push('Informe o nome da loja (mínimo 2 caracteres).');
  if (address.length < 3) errors.push('Informe o endereço da loja (rua, número).');
  if (neighborhood.length < 2) errors.push('Informe o bairro da loja (usado para classificar as lojas por região).');
  return { errors, values: { name, description, sells, address, neighborhood, city } };
}

/** Cria a loja junto com o cadastro do usuário (status pending até o admin aprovar). */
async function createStoreForUser(userId, body) {
  const { errors, values } = parseStoreFields(body);
  if (errors.length) return { ok: false, errors };
  const slug = await uniqueSlug(values.name);
  const info = await db.prepare(`
    INSERT INTO stores (user_id, name, slug, description, sells, address, neighborhood, city, status)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending')
  `).run(
    userId,
    values.name,
    slug,
    values.description,
    values.sells,
    values.address,
    values.neighborhood,
    values.city,
  );
  return { ok: true, store: await db.prepare('SELECT * FROM stores WHERE id = ?').get(info.lastInsertRowid) };
}

/** A loja (ou o administrador) edita dados e endereço; o slug acompanha o nome.
 *  Se a loja havia sido recusada, a edição a devolve para análise do administrador. */
async function updateStore(storeId, body) {
  const store = await db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
  if (!store) return { ok: false, errors: ['Loja não encontrada.'] };
  const { errors, values } = parseStoreFields(body);
  if (errors.length) return { ok: false, errors };
  const slug = await uniqueSlug(values.name, store.id);
  const resubmit = store.status === 'rejected';
  await db.prepare(`
    UPDATE stores SET name = ?, slug = ?, description = ?, sells = ?, address = ?, neighborhood = ?, city = ?,
      status = ?, rejection_reason = ?, decided_at = ?
    WHERE id = ?
  `).run(
    values.name,
    slug,
    values.description,
    values.sells,
    values.address,
    values.neighborhood,
    values.city,
    resubmit ? 'pending' : store.status,
    resubmit ? '' : store.rejection_reason,
    resubmit ? null : store.decided_at,
    store.id,
  );
  return { ok: true, store: await db.prepare('SELECT * FROM stores WHERE id = ?').get(store.id) };
}

/** Exclusão definitiva de uma loja pelo administrador (produtos removidos em cascata). */
async function deleteStore(storeId) {
  const store = await db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
  if (!store) return { ok: false, error: 'Loja não encontrada.' };
  await db.prepare('DELETE FROM stores WHERE id = ?').run(storeId);
  await db.prepare('UPDATE users SET is_store = 0 WHERE id = ?').run(store.user_id);
  return { ok: true, userId: store.user_id };
}

/** Aprovação/recusa manual feita pelo administrador. */
async function decideStore(storeId, decision, reason = '') {
  const store = await db.prepare('SELECT * FROM stores WHERE id = ?').get(storeId);
  if (!store) return { ok: false, error: 'Loja não encontrada.' };
  const approve = decision === 'approve';
  await db.prepare(`
    UPDATE stores SET status = ?, rejection_reason = ?, decided_at = datetime('now') WHERE id = ?
  `).run(approve ? 'approved' : 'rejected', approve ? '' : String(reason || '').trim().slice(0, 300), storeId);
  return { ok: true };
}

/** Validação e gravação de produto (preço informativo; sem checkout). */
function parseProduct(body) {
  const name = String(body.name || '').trim().slice(0, 120);
  const description = String(body.description || '').trim().slice(0, 1000);
  const priceRaw = String(body.price ?? '').trim().replace(',', '.');
  const stockRaw = String(body.stock ?? '').trim();
  const price = priceRaw === '' ? 0 : Number(priceRaw);
  const stock = stockRaw === '' ? 0 : Number(stockRaw);
  const errors = [];
  if (name.length < 2) errors.push('Informe o nome do produto (mínimo 2 caracteres).');
  if (!Number.isFinite(price) || price < 0) errors.push('Preço inválido (use um número maior ou igual a zero).');
  if (!Number.isInteger(stock) || stock < 0) errors.push('Estoque inválido (informe um número inteiro maior ou igual a zero).');
  return { errors, values: { name, description, price: Math.round(price * 100) / 100, stock } };
}

async function addProduct(storeId, body) {
  const { errors, values } = parseProduct(body);
  if (errors.length) return { ok: false, errors };
  const info = await db.prepare(`
    INSERT INTO store_products (store_id, name, description, price, stock) VALUES (?, ?, ?, ?, ?)
  `).run(storeId, values.name, values.description, values.price, values.stock);
  return { ok: true, product: await db.prepare('SELECT * FROM store_products WHERE id = ?').get(info.lastInsertRowid) };
}

async function updateProduct(storeId, productId, body) {
  const existing = await db.prepare('SELECT * FROM store_products WHERE id = ? AND store_id = ?').get(productId, storeId);
  if (!existing) return { ok: false, errors: ['Produto não encontrado.'] };
  const { errors, values } = parseProduct(body);
  if (errors.length) return { ok: false, errors };
  await db.prepare(`
    UPDATE store_products SET name = ?, description = ?, price = ?, stock = ? WHERE id = ? AND store_id = ?
  `).run(values.name, values.description, values.price, values.stock, productId, storeId);
  return { ok: true };
}

async function deleteProduct(storeId, productId) {
  const r = await db.prepare('DELETE FROM store_products WHERE id = ? AND store_id = ?').run(productId, storeId);
  return r.changes > 0;
}

module.exports = {
  normalizeText,
  slugify,
  getStoreByUser,
  getStoreById,
  listAllStores,
  syncStoreOwner,
  getApprovedStoreBySlug,
  listApprovedStores,
  listStoreLocations,
  listPendingStores,
  listStoreProducts,
  classifyStores,
  parseStoreFields,
  createStoreForUser,
  updateStore,
  deleteStore,
  decideStore,
  addProduct,
  updateProduct,
  deleteProduct,
};
