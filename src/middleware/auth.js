// Middlewares de sessão/autenticação.
const { db } = require('../db');

async function currentUser(req, res, next) {
  req.user = null;
  res.locals.user = null;
  if (req.session && req.session.userId) {
    const user = await db.prepare('SELECT * FROM users WHERE id = ?').get(req.session.userId);
    if (user) {
      req.user = user;
      res.locals.user = user;
    }
  }
  next();
}

function requireAuth(req, res, next) {
  if (!req.user) {
    if (req.accepts('html')) return res.redirect('/entrar?next=' + encodeURIComponent(req.originalUrl));
    return res.status(401).json({ error: 'Faça login para continuar.' });
  }
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') {
    if (req.accepts('html')) return res.status(403).render('error', { title: 'Acesso restrito', message: 'Esta área é exclusiva do administrador do site (você).' });
    return res.status(403).json({ error: 'Acesso restrito ao administrador.' });
  }
  next();
}

async function unreadCount(req, res, next) {
  res.locals.unread = 0;
  if (req.user) {
    const row = await db.prepare('SELECT COUNT(*) AS c FROM messages WHERE receiver_id = ? AND read_at IS NULL').get(req.user.id);
    res.locals.unread = row.c;
  }
  next();
}

module.exports = { currentUser, requireAuth, requireAdmin, unreadCount };
