// Proteção CSRF simples baseada em token por sessão.
const crypto = require('crypto');

function csrf(req, res, next) {
  if (!req.session.csrfToken) {
    req.session.csrfToken = crypto.randomBytes(24).toString('hex');
  }
  res.locals.csrfToken = req.session.csrfToken;

  const safeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method);
  if (safeMethod) return next();

  const sent = req.body && req.body._csrf;
  if (!sent || sent !== req.session.csrfToken) {
    return res.status(403).render('error', {
      title: 'Sessão expirada',
      message: 'Formulário expirado. Volte, recarregue a página e tente novamente.',
    });
  }
  next();
}

module.exports = { csrf };
