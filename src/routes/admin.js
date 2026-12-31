// Painel do administrador do site (dono): aprovação manual das vagas,
// exclusão de publicações, fila de pedidos de contratação, visão geral dos
// cadastros e acesso às mensagens de todos os usuários.
const express = require('express');
const { db } = require('../db');
const { requireAdmin } = require('../middleware/auth');
const { decideVacancy, deleteVacancy } = require('../services/vacancies');
const { processQueue, queueStats, listRecentQueue } = require('../services/queue');
const {
  listPendingStores, listAllStores, getStoreById, decideStore,
  updateStore, deleteStore, syncStoreOwner,
  listStoreProducts, addProduct, updateProduct, deleteProduct,
} = require('../services/stores');
const { clampPage, MESSAGE_TTL_DAYS } = require('../services/messages');
const { timeAgo, formatPhone, formatPrice, MESSAGE_TYPE_LABELS } = require('../utils/helpers');
const { savePhoto, PRODUCT_PHOTO_MAX_PX } = require('../services/photos');

const router = express.Router();
const photoOptions = { maxPx: PRODUCT_PHOTO_MAX_PX, fit: 'inside' };
const uploadedPhoto = (req) => (req.file ? savePhoto(req.file, photoOptions) : null);
router.use(requireAdmin);

const PER_PAGE = 25;

router.get('/admin', async (req, res) => {
  const pending = (await db.prepare(`
    SELECT v.*, p.name AS profession_name, u.name AS seeker_name, u.phone AS seeker_phone
    FROM vacancies v
    JOIN professions p ON p.id = v.profession_id
    JOIN users u ON u.id = v.seeker_id
    WHERE v.status = 'pending'
    ORDER BY v.created_at ASC
  `).all()).map((v) => ({ ...v, time_ago: timeAgo(v.created_at), seeker_phone_fmt: formatPhone(v.seeker_phone) }));

  // Candidaturas aguardando resposta (revisão do administrador).
  const pendingApplications = (await db.prepare(`
    SELECT a.*, v.title AS vacancy_title, v.profession_id,
           p.name AS profession_name,
           u.name AS provider_name, u.phone AS provider_phone, u.photo AS provider_photo
    FROM applications a
    JOIN vacancies v ON v.id = a.vacancy_id
    JOIN professions p ON p.id = v.profession_id
    JOIN users u ON u.id = a.provider_id
    WHERE a.status = 'pending'
    ORDER BY a.created_at ASC
    LIMIT 100
  `).all()).map((a) => ({ ...a, time_ago: timeAgo(a.created_at), provider_phone_fmt: formatPhone(a.provider_phone) }));

  const allVacancies = (await db.prepare(`
    SELECT v.*, p.name AS profession_name, u.name AS seeker_name,
      (SELECT COUNT(*) FROM applications a WHERE a.vacancy_id = v.id) AS application_count
    FROM vacancies v
    JOIN professions p ON p.id = v.profession_id
    JOIN users u ON u.id = v.seeker_id
    ORDER BY CASE v.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, v.created_at DESC
    LIMIT 100
  `).all()).map((v) => ({ ...v, time_ago: timeAgo(v.created_at) }));

  // Um prestador pode ter várias profissões (user_professions).
  const userProfessionRows = await db.prepare(`
    SELECT up.user_id, p.name FROM user_professions up
    JOIN professions p ON p.id = up.profession_id
    ORDER BY p.category_order, p.name COLLATE NOCASE
  `).all();
  const professionsByUser = new Map();
  for (const row of userProfessionRows) {
    if (!professionsByUser.has(row.user_id)) professionsByUser.set(row.user_id, []);
    professionsByUser.get(row.user_id).push(row.name);
  }
  const users = (await db.prepare(
    'SELECT * FROM users ORDER BY created_at DESC LIMIT 100'
  ).all()).map((u) => ({
    ...u,
    profession_names: (professionsByUser.get(u.id) || []).join(', ') || 'sem profissão',
    phone_fmt: formatPhone(u.phone),
    time_ago: timeAgo(u.created_at),
  }));

  const pendingStores = (await listPendingStores()).map((s) => ({
    ...s,
    owner_phone_fmt: formatPhone(s.owner_phone),
    time_ago: timeAgo(s.created_at),
  }));

  const stats = {
    users: (await db.prepare('SELECT COUNT(*) c FROM users').get()).c,
    providers: (await db.prepare('SELECT COUNT(*) c FROM users WHERE is_provider = 1').get()).c,
    stores: (await db.prepare('SELECT COUNT(*) c FROM stores').get()).c,
    pendingStores: pendingStores.length,
    vacancies: (await db.prepare('SELECT COUNT(*) c FROM vacancies').get()).c,
    pendingVacancies: pending.length,
    expiredVacancies: (await db.prepare("SELECT COUNT(*) c FROM vacancies WHERE status = 'expired'").get()).c,
    applications: (await db.prepare('SELECT COUNT(*) c FROM applications').get()).c,
    pendingApplications: (await db.prepare("SELECT COUNT(*) c FROM applications WHERE status = 'pending'").get()).c,
    messages: (await db.prepare('SELECT COUNT(*) c FROM messages').get()).c,
  };

  res.render('admin', {
    title: 'Administração — PMW Vagas',
    pending,
    pendingApplications,
    pendingStores,
    allVacancies,
    users,
    stats,
    queue: await queueStats(),
    recentQueue: (await listRecentQueue(20)).map((q) => ({ ...q, time_ago: timeAgo(q.created_at) })),
  });
});

// Todas as mensagens dos usuários (mais novas primeiro, paginadas).
router.get('/admin/mensagens', async (req, res) => {
  const total = (await db.prepare('SELECT COUNT(*) c FROM messages').get()).c;
  const pager = clampPage(req.query.page, PER_PAGE, total);

  const messages = (await db.prepare(`
    SELECT m.*,
           s.name AS sender_name, s.phone AS sender_phone, s.photo AS sender_photo,
           r.name AS receiver_name, r.phone AS receiver_phone,
           v.title AS vacancy_title
    FROM messages m
    JOIN users s ON s.id = m.sender_id
    JOIN users r ON r.id = m.receiver_id
    LEFT JOIN vacancies v ON v.id = m.vacancy_id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT ? OFFSET ?
  `).all(pager.perPage, pager.offset)).map((m) => ({
    ...m,
    time_ago: timeAgo(m.created_at),
    type_label: MESSAGE_TYPE_LABELS[m.type] || 'Mensagem',
  }));

  const unread = (await db.prepare('SELECT COUNT(*) c FROM messages WHERE read_at IS NULL').get()).c;

  res.render('admin_messages', {
    title: 'Mensagens dos usuários — PMW Vagas',
    messages,
    total,
    unreadTotal: unread,
    pager,
    messageTtlDays: MESSAGE_TTL_DAYS,
  });
});

// Aprovação / recusa manual de vagas (feita pelo administrador).
router.post('/admin/vagas/:id/decisao', async (req, res) => {
  const decision = req.body.decision === 'approve' ? 'approve' : 'reject';
  const result = await decideVacancy(Number(req.params.id), decision, req.body.reason || '');
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect('/admin');
});

// Revisão das candidaturas pelo administrador (aceitar/recusar).
router.post('/admin/candidaturas/:id/decisao', async (req, res) => {
  const { decideApplication } = require('../services/applications');
  const decision = req.body.decision === 'accept' ? 'accept' : 'reject';
  const result = await decideApplication(req.user, Number(req.params.id), decision, req.body.reason || '', true);
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect('/admin');
});

/* ---------- Administração completa das lojas parceiras ---------- */

function adminStoreLocals(store, extra = {}) {
  return {
    title: `Configurar ${store.name} — PMW Vagas`,
    metaRobots: 'noindex, nofollow',
    store,
    panelPrefix: `/admin/lojas/${store.id}`,
    isAdmin: true,
    products: [],
    errors: [],
    form: null,
    productForm: null,
    ...extra,
  };
}

async function loadAdminStore(req, res, next) {
  const store = await getStoreById(Number(req.params.id));
  if (!store) {
    return res.status(404).render('error', { title: 'Loja não encontrada', message: 'Loja não encontrada.' });
  }
  req.adminStore = store;
  next();
}

router.get('/admin/lojas', async (req, res) => {
  const all = (await listAllStores()).map((s) => ({
    ...s,
    owner_phone_fmt: formatPhone(s.owner_phone),
    time_ago: timeAgo(s.created_at),
  }));
  res.render('admin_stores', {
    title: 'Administração de lojas — PMW Vagas',
    metaRobots: 'noindex, nofollow',
    stores: all,
    stats: {
      total: all.length,
      pending: all.filter((s) => s.status === 'pending').length,
      approved: all.filter((s) => s.status === 'approved').length,
      rejected: all.filter((s) => s.status === 'rejected').length,
    },
  });
});

router.get('/admin/lojas/:id', loadAdminStore, async (req, res) => {
  const products = (await listStoreProducts(req.adminStore.id)).map((p) => ({
    ...p,
    price_fmt: formatPrice(p.price),
  }));
  res.render('admin_store_detail', adminStoreLocals(req.adminStore, { products }));
});

router.post('/admin/lojas/:id/decisao', async (req, res) => {
  const decision = req.body.decision === 'approve' ? 'approve' : 'reject';
  const result = await decideStore(Number(req.params.id), decision, req.body.reason || '');
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.error });
  res.redirect('/admin/lojas?msg=' + (decision === 'approve' ? 'loja-aprovada' : 'loja-recusada'));
});

router.post('/admin/lojas/:id/dados', loadAdminStore, async (req, res) => {
  const result = await updateStore(req.adminStore.id, req.body, await uploadedPhoto(req));
  if (!result.ok) {
    const products = (await listStoreProducts(req.adminStore.id)).map((p) => ({ ...p, price_fmt: formatPrice(p.price) }));
    return res.status(400).render('admin_store_detail', adminStoreLocals(req.adminStore, {
      products, errors: result.errors, form: req.body,
    }));
  }
  await syncStoreOwner(result.store);
  res.redirect(`/admin/lojas/${req.adminStore.id}?ok=dados`);
});

router.post('/admin/lojas/:id/excluir', loadAdminStore, async (req, res) => {
  const result = await deleteStore(req.adminStore.id);
  if (!result.ok) return res.status(404).render('error', { title: 'Erro', message: result.error });
  res.redirect('/admin/lojas?msg=loja-excluida');
});

router.post('/admin/lojas/:id/produtos', loadAdminStore, async (req, res) => {
  const result = await addProduct(req.adminStore.id, req.body, await uploadedPhoto(req));
  if (!result.ok) {
    const products = (await listStoreProducts(req.adminStore.id)).map((p) => ({ ...p, price_fmt: formatPrice(p.price) }));
    return res.status(400).render('admin_store_detail', adminStoreLocals(req.adminStore, {
      products, errors: result.errors, productForm: req.body,
    }));
  }
  res.redirect(`/admin/lojas/${req.adminStore.id}?ok=produto`);
});

router.post('/admin/lojas/:id/produtos/:prodId/editar', loadAdminStore, async (req, res) => {
  const result = await updateProduct(req.adminStore.id, Number(req.params.prodId), req.body, await uploadedPhoto(req));
  if (!result.ok) return res.status(400).render('error', { title: 'Erro', message: result.errors.join(' ') });
  res.redirect(`/admin/lojas/${req.adminStore.id}?ok=produto-editado`);
});

router.post('/admin/lojas/:id/produtos/:prodId/excluir', loadAdminStore, async (req, res) => {
  const ok = await deleteProduct(req.adminStore.id, Number(req.params.prodId));
  if (!ok) return res.status(404).render('error', { title: 'Erro', message: 'Produto não encontrado.' });
  res.redirect(`/admin/lojas/${req.adminStore.id}?ok=produto-excluido`);
});

// Exclusão definitiva de uma publicação (vaga) pelo administrador.
router.post('/admin/vagas/:id/excluir', async (req, res) => {
  const result = await deleteVacancy(Number(req.params.id));
  if (!result.ok) return res.status(404).render('error', { title: 'Erro', message: result.error });
  res.redirect('/admin?msg=vaga-excluida');
});

// Exclusão definitiva de um usuário/inscrito pelo administrador.
router.post('/admin/usuarios/:id/excluir', async (req, res) => {
  const { deleteUserById } = require('../services/users');
  const result = await deleteUserById(Number(req.params.id), req.user.id);
  if (!result.ok) {
    const msg = result.error && result.error.includes('própria conta') ? 'usuario-proprio' : 'usuario-nao-encontrado';
    return res.redirect('/admin?msg=' + encodeURIComponent(msg));
  }
  res.redirect('/admin?msg=usuario-excluido');
});

router.post('/admin/fila/processar', async (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.body.limit, 10) || 20, 1), 200);
  await processQueue(limit);
  res.redirect('/admin');
});

module.exports = router;
