// Montagem da aplicação Express.
// Este arquivo é o entrypoint detectado pela Vercel (preset Express):
// exporta o app pronto para receber requisições (serverless).
const path = require('path');
const express = require('express');
const session = require('express-session');

const { pgPool, ready } = require('./db');
const { currentUser, unreadCount } = require('./middleware/auth');
const { csrf } = require('./middleware/csrf');
const { upload } = require('./middleware/upload');
const { processQueue } = require('./services/queue');
const { expireVacancies } = require('./services/expiry');
const { purgeOldMessages } = require('./services/messages');

const authRoutes = require('./routes/auth');
const homeRoutes = require('./routes/home');
const providersRoutes = require('./routes/providers');
const lojasRoutes = require('./routes/lojas');
const storePanelRoutes = require('./routes/store_panel');
const searchRoutes = require('./routes/search');
const vacanciesRoutes = require('./routes/vacancies');
const dashboardRoutes = require('./routes/dashboard');
const adminRoutes = require('./routes/admin');
const photosRoutes = require('./routes/photos');

const SESSION_SECRET = process.env.SESSION_SECRET || 'pmwvagas-dev-secret-change-in-production';
if (process.env.NODE_ENV === 'production' && !process.env.SESSION_SECRET) {
  console.warn('[aviso] SESSION_SECRET não definida em produção — configure essa variável na Vercel.');
}

function buildSessionStore() {
  if (!pgPool) return undefined; // SQLite local: MemoryStore
  const PgSession = require('connect-pg-simple')(session);
  return new PgSession({
    pool: pgPool,
    tableName: 'user_sessions',
    createTableIfMissing: true,
  });
}

function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.set('view engine', 'ejs');
  app.set('views', path.join(__dirname, '..', 'views'));

  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(express.static(path.join(__dirname, '..', 'public'), { maxAge: '1h' }));

  // Com Postgres (produção), garante que tabelas e profissões existam antes de
  // qualquer consulta — inclusive em cold starts da Vercel.
  app.use(async (req, res, next) => {
    if (ready) await ready;
    next();
  });

  // Fotos de perfil ficam no banco e não dependem de sessão/CSRF: servidas direto.
  app.use(photosRoutes);

  // Na Vercel não existe o timer do server.js: aproveita as requisições para
  // processar a fila de convites (no máximo a cada 55s por instância).
  if (process.env.VERCEL && !process.env.PMW_DISABLE_QUEUE_TIMER) {
    let lastQueueRun = 0;
    app.use(async (req, res, next) => {
      const now = Date.now();
      if (now - lastQueueRun > 55_000) {
        lastQueueRun = now;
        try {
          await processQueue(5);
        } catch (e) {
          console.error('[fila] erro:', e.message);
        }
      }
      next();
    });
  }

  app.use(session({
    secret: SESSION_SECRET,
    store: buildSessionStore(),
    resave: false,
    saveUninitialized: false,
    proxy: true,
    cookie: { httpOnly: true, sameSite: 'lax', secure: 'auto', maxAge: 1000 * 60 * 60 * 24 * 7 },
  }));

  app.use(currentUser);

  // Limpeza automática a cada requisição (funciona também na Vercel, sem cron):
  // vagas publicadas há mais de 7 dias expiram e mensagens com 3+ dias são excluídas.
  app.use(async (req, res, next) => {
    try {
      await expireVacancies();
      await purgeOldMessages();
    } catch (e) {
      console.error('[limpeza automática] erro:', e.message);
    }
    next();
  });

  app.use(unreadCount);

  // Variáveis globais das views (antes do CSRF para páginas de erro renderizarem).
  const helpers = require('./utils/helpers');
  app.use((req, res, next) => {
    res.locals.title = 'PMW Vagas';
    res.locals.path = req.path;
    res.locals.query = req.query;
    Object.assign(res.locals, helpers); // formatPhone, stars, timeAgo, esc…

    // Compartilhamento de links (WhatsApp, Facebook, X…): toda página tem
    // título, descrição e uma foto de capa. As rotas podem sobrescrever
    // metaTitle/metaDescription/metaImage/metaType/metaUrl.
    const siteUrl = (process.env.BASE_URL
      || `${req.protocol}://${req.get('host') || 'pmwvagas.vercel.app'}`).replace(/\/+$/, '');
    res.locals.siteUrl = siteUrl;
    res.locals.absoluteUrl = (p) => {
      const value = String(p || '');
      return /^https?:\/\//i.test(value) ? value : `${siteUrl}/${value.replace(/^\/+/, '')}`;
    };
    res.locals.metaTitle = 'PMW Vagas — Profissionais e vagas de trabalho';
    res.locals.metaDescription = 'Encontre profissionais avaliados por profissão ou publique sua vaga grátis. O PMW Vagas conecta contratantes e prestadores de serviço em todo o Brasil.';
    res.locals.metaImage = '/img/share.jpg';
    res.locals.metaImageWidth = 1200;
    res.locals.metaImageHeight = 630;
    res.locals.metaType = 'website';
    res.locals.metaUrl = siteUrl + req.path;
    res.locals.metaRobots = 'index, follow';
    // Painéis e autenticação não precisam aparecer em buscadores.
    if (/^\/(painel|admin|entrar|cadastrar|lojas\/[a-z0-9-]+\/)/.test(req.path)) {
      res.locals.metaRobots = 'noindex, nofollow';
    }
    next();
  });

  // Formulários multipart (com foto) precisam ser parseados ANTES do CSRF,
  // senão req.body._csrf chega vazio. Aqui só consumimos o upload e seguimos.
  const preParse = (fields) => {
    const mw = Array.isArray(fields) ? upload.fields(fields) : upload.single(fields);
    return (req, res, next) => mw(req, res, (err) => next(err));
  };
  app.post('/cadastrar', preParse([
    { name: 'photo', maxCount: 1 },
    { name: 'store_photo', maxCount: 1 },
  ]));
  app.post('/painel/perfil', preParse('photo'));
  // Fotos da loja e dos produtos (painel do dono e painel do administrador).
  app.use((req, res, next) => {
    if (req.method === 'POST' && /^\/(painel\/loja|admin\/lojas)/.test(req.path)
        && req.is('multipart/form-data')) {
      return preParse('photo')(req, res, next);
    }
    next();
  });

  app.use(csrf);

  app.use(authRoutes);
  app.use(homeRoutes);
  app.use(providersRoutes);
  app.use(lojasRoutes);
  app.use(storePanelRoutes);
  app.use(searchRoutes);
  app.use(vacanciesRoutes);
  app.use(dashboardRoutes);
  app.use(adminRoutes);

  // 404
  app.use((req, res) => {
    res.status(404).render('error', { title: 'Página não encontrada', message: 'A página que você procura não existe.' });
  });

  // Erros
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (res.headersSent) return next(err);
    if (err && err.code === 'LIMIT_FILE_SIZE') {
      return res.status(400).render('error', { title: 'Foto muito grande', message: 'A foto precisa ter no máximo 4 MB.' });
    }
    if (err && err.message && err.message.includes('Formato de foto')) {
      return res.status(400).render('error', { title: 'Foto inválida', message: err.message });
    }
    console.error(err);
    res.status(500).render('error', { title: 'Erro interno', message: 'Algo deu errado. Tente novamente.' });
  });

  return app;
}

// A Vercel importa este módulo e usa o app exportado como função serverless.
const app = createApp();
module.exports = app;
module.exports.createApp = createApp;
module.exports.SESSION_SECRET = SESSION_SECRET;
