// Lista de prestadores separada por profissão (Construção Civil primeiro),
// ordenada pelas avaliações — quanto melhor avaliado, mais acima — e ações
// diretas: Contratar (profissionais disponíveis) e Avaliar (profissionais cadastrados).
const express = require('express');
const { getProvidersGroupedByProfession, getSearchableProviders } = require('../services/ranking');
const { hireProvider, rateProvider } = require('../services/providers');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/prestadores', async (req, res) => {
  const [groups, topRated] = await Promise.all([
    getProvidersGroupedByProfession(),
    getSearchableProviders(),
  ]);
  res.render('providers', {
    title: 'Lista de profissionais — PMW Vagas',
    metaTitle: 'Profissionais por profissão — PMW Vagas',
    metaDescription: 'Veja profissionais avaliados por clientes, separados por profissão: Construção Civil, reformas, beleza, tecnologia e muito mais. Contrate ou avalie no PMW Vagas.',
    groups,
    topRated: topRated.slice(0, 12),
  });
});

/** Volta para a página de origem (mesmo host) já com o aviso de sucesso na URL. */
function returnTo(req, ok, fallback) {
  const ref = req.get('referer');
  if (ref) {
    try {
      const url = new URL(ref);
      if (url.host === req.get('host')) {
        url.searchParams.set('ok', ok);
        return url.pathname + '?' + url.searchParams.toString() + url.hash;
      }
    } catch (e) { /* URL inválida: usa o fallback */ }
  }
  return fallback;
}

// Contratar profissional disponível → ele fica "trabalhando" e recebe o contato nas mensagens.
router.post('/prestadores/:id/contratar', requireAuth, async (req, res) => {
  const result = await hireProvider(req.user, Number(req.params.id));
  if (!result.ok) {
    return res.status(400).render('error', { title: 'Não foi possível contratar', message: result.error });
  }
  res.redirect(returnTo(req, 'contratado', '/prestadores?ok=contratado'));
});

// Avaliar profissional cadastrado (somente usuários logados/cadastrados).
router.post('/prestadores/:id/avaliar', requireAuth, async (req, res) => {
  const result = await rateProvider(req.user, Number(req.params.id), req.body.rating);
  if (!result.ok) {
    return res.status(400).render('error', { title: 'Não foi possível avaliar', message: result.error });
  }
  res.redirect(returnTo(req, 'avaliacao', '/prestadores?ok=avaliacao'));
});

module.exports = router;
