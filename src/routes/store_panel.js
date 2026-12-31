// Painel administrativo da loja: dados/endereço da loja + cadastro de
// produtos e estoque (sem vendas nem pagamentos nesta etapa).
const express = require('express');
const { requireAuth } = require('../middleware/auth');
const {
  getStoreByUser,
  listStoreProducts,
  updateStore,
  syncStoreOwner,
  addProduct,
  updateProduct,
  deleteProduct,
} = require('../services/stores');
const { formatPrice } = require('../utils/helpers');
const { savePhoto, PRODUCT_PHOTO_MAX_PX } = require('../services/photos');

const router = express.Router();
const photoOptions = { maxPx: PRODUCT_PHOTO_MAX_PX, fit: 'inside' };
const uploadedPhoto = (req) => (req.file ? savePhoto(req.file, photoOptions) : null);

async function requireStore(req, res, next) {
  if (!req.user.is_store) {
    return res.status(403).render('error', {
      title: 'Acesso restrito',
      message: 'Esta área é exclusiva de contas cadastradas como loja parceira.',
    });
  }
  const store = await getStoreByUser(req.user.id);
  if (!store) {
    return res.status(404).render('error', {
      title: 'Loja não encontrada',
      message: 'Não foi possível localizar a loja vinculada a esta conta.',
    });
  }
  req.store = store;
  next();
}

// Só exige login/perfil de loja nas rotas do painel da loja.
router.use('/painel/loja', requireAuth, requireStore);

function panelLocals(store, extra = {}) {
  return {
    title: 'Painel da loja — PMW Vagas',
    metaRobots: 'noindex, nofollow',
    store,
    products: [],
    errors: [],
    form: null,
    productForm: null,
    ...extra,
  };
}

router.get('/painel/loja', async (req, res) => {
  const products = (await listStoreProducts(req.store.id)).map((p) => ({
    ...p,
    price_fmt: formatPrice(p.price),
  }));
  res.render('store_panel', panelLocals(req.store, { products }));
});

/* ---------- Dados e endereço da loja ---------- */
router.post('/painel/loja/dados', async (req, res) => {
  const result = await updateStore(req.store.id, req.body, await uploadedPhoto(req));
  if (!result.ok) {
    const products = (await listStoreProducts(req.store.id)).map((p) => ({ ...p, price_fmt: formatPrice(p.price) }));
    return res.status(400).render('store_panel', panelLocals(req.store, {
      products,
      errors: result.errors,
      form: req.body,
    }));
  }
  // Mantém o bairro/cidade da conta sincronizados com a loja para a ordenação.
  await syncStoreOwner(result.store);
  res.redirect('/painel/loja?ok=dados');
});

/* ---------- Produtos e estoque ---------- */
router.post('/painel/loja/produtos', async (req, res) => {
  const result = await addProduct(req.store.id, req.body, await uploadedPhoto(req));
  if (!result.ok) {
    const products = (await listStoreProducts(req.store.id)).map((p) => ({ ...p, price_fmt: formatPrice(p.price) }));
    return res.status(400).render('store_panel', panelLocals(req.store, {
      products,
      errors: result.errors,
      productForm: req.body,
    }));
  }
  res.redirect('/painel/loja?ok=produto');
});

router.post('/painel/loja/produtos/:id/editar', async (req, res) => {
  const result = await updateProduct(req.store.id, Number(req.params.id), req.body, await uploadedPhoto(req));
  if (!result.ok) {
    return res.status(400).render('error', { title: 'Erro', message: result.errors.join(' ') });
  }
  res.redirect('/painel/loja?ok=produto-editado');
});

router.post('/painel/loja/produtos/:id/excluir', async (req, res) => {
  const ok = await deleteProduct(req.store.id, Number(req.params.id));
  if (!ok) return res.status(404).render('error', { title: 'Erro', message: 'Produto não encontrado.' });
  res.redirect('/painel/loja?ok=produto-excluido');
});

module.exports = router;
