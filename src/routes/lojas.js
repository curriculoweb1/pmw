// Vitrine pública de lojas parceiras (ordenada por proximidade do endereço
// informado pelo visitante/usuário) e página individual de cada loja aprovada.
const express = require('express');
const {
  listApprovedStores,
  listStoreLocations,
  getApprovedStoreBySlug,
  listStoreProducts,
  classifyStores,
} = require('../services/stores');

const router = express.Router();

router.get('/lojas', async (req, res) => {
  const reference = {
    neighborhood: req.query.bairro !== undefined
      ? String(req.query.bairro || '').trim().slice(0, 120)
      : String((req.user && req.user.neighborhood) || '').trim(),
    city: req.query.cidade !== undefined
      ? String(req.query.cidade || '').trim().slice(0, 120)
      : String((req.user && req.user.city) || '').trim(),
  };

  res.render('lojas', {
    title: 'Lojas parceiras — PMW Vagas',
    metaTitle: 'Lojas parceiras — PMW Vagas',
    metaDescription: 'Conheça as lojas parceiras do PMW Vagas: nome, descrição, endereço, produtos e página própria de cada loja dentro da plataforma.',
    classified: classifyStores(await listApprovedStores(), reference),
    locations: await listStoreLocations(),
    reference,
  });
});

router.get('/lojas/:slug', async (req, res) => {
  const store = await getApprovedStoreBySlug(req.params.slug);
  if (!store) {
    return res.status(404).render('error', {
      title: 'Loja não encontrada',
      message: 'Esta loja não existe ou ainda não foi aprovada.',
    });
  }
  res.render('store_detail', {
    title: `${store.name} — PMW Vagas`,
    metaTitle: `${store.name} — Lojas parceiras PMW Vagas`,
    metaDescription: `${store.description || store.sells || 'Loja parceira do PMW Vagas'}. Bairro: ${store.neighborhood || 'não informado'}.`,
    store,
    products: await listStoreProducts(store.id),
  });
});

module.exports = router;
