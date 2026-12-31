// Cadastro, login e logout.
const express = require('express');
const { db, getProfessions, setUserProfessions } = require('../db');
const { validateProfessions } = require('../services/professions');
const { parseStoreFields, createStoreForUser } = require('../services/stores');
const { savePhoto, PRODUCT_PHOTO_MAX_PX } = require('../services/photos');
const { hashPassword, verifyPassword } = require('../utils/password');
const { normalizePhone } = require('../utils/phone');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

async function firstUserIsAdmin() {
  const count = await db.prepare('SELECT COUNT(*) AS c FROM users').get();
  return count.c === 0; // O primeiro cadastro é o dono do site (aprova as vagas).
}

router.get('/cadastrar', async (req, res) => {
  if (req.user) return res.redirect('/painel');
  res.render('register', {
    title: 'Criar conta',
    errors: [],
    values: {},
    professions: await getProfessions(),
    selectedProfessionIds: [],
    firstAdmin: await firstUserIsAdmin(),
  });
});

router.post('/cadastrar', async (req, res) => {
  // Prestadores podem escolher quantas profissões quiserem (pelo menos uma).
  const profSelection = await validateProfessions(req.body);
  const wantsStore = req.body.is_store === 'on' || req.body.is_store === '1';
  const values = {
    name: String(req.body.name || '').trim(),
    phone: String(req.body.phone || '').trim(),
    profession_id: profSelection.validIds[0] || '',
    profession_ids: profSelection.validIds,
    about: String(req.body.about || '').trim().slice(0, 500),
    address: String(req.body.address || '').trim().slice(0, 300),
    neighborhood: String(req.body.neighborhood || '').trim().slice(0, 120),
    city: String(req.body.city || '').trim().slice(0, 120),
    is_provider: !wantsStore && (req.body.is_provider === 'on' || req.body.is_provider === '1'),
    is_seeker: !wantsStore && (req.body.is_seeker === 'on' || req.body.is_seeker === '1'),
    is_store: wantsStore,
    store_name: String(req.body.store_name || '').trim().slice(0, 120),
    store_description: String(req.body.store_description || '').trim().slice(0, 1500),
    store_sells: String(req.body.store_sells || '').trim().slice(0, 500),
    store_address: String(req.body.store_address || '').trim().slice(0, 300),
    store_neighborhood: String(req.body.store_neighborhood || '').trim().slice(0, 120),
    store_city: String(req.body.store_city || '').trim().slice(0, 120),
  };
  const password = String(req.body.password || '');
  const errors = [];

  if (values.name.length < 3) errors.push('Informe seu nome completo (mínimo 3 caracteres).');

  const phone = normalizePhone(values.phone);
  if (!phone.ok) errors.push(phone.error);
  else {
    const exists = await db.prepare('SELECT id FROM users WHERE phone = ?').get(phone.normalized);
    if (exists) errors.push('Este telefone já está cadastrado. Faça login.');
  }

  if (password.length < 6) errors.push('A senha precisa ter pelo menos 6 caracteres.');

  const wantsProvider = values.is_provider;
  const wantsSeeker = values.is_seeker;
  if (wantsStore) {
    const storeCheck = parseStoreFields({
      name: values.store_name,
      description: values.store_description,
      sells: values.store_sells,
      address: values.store_address,
      neighborhood: values.store_neighborhood,
      city: values.store_city,
    });
    if (storeCheck.errors.length) errors.push(...storeCheck.errors);
  } else if (!wantsProvider && !wantsSeeker) {
    errors.push('Marque pelo menos uma opção: "Prestador de serviços", "Contratante" ou "Loja".');
  }

  if (wantsProvider) {
    if (!profSelection.ids.length) {
      errors.push('Prestadores devem escolher a profissão (pode adicionar várias, mas pelo menos uma é obrigatória).');
    } else if (!profSelection.allValid) {
      errors.push('Uma das profissões escolhidas é inválida. Remova e escolha novamente.');
    }
  }

  const userPhoto = req.files && req.files.photo ? req.files.photo[0] : null;
  const storePhoto = req.files && req.files.store_photo ? req.files.store_photo[0] : null;
  if (!userPhoto) errors.push('A foto de perfil é obrigatória.');
  if (wantsStore && !storePhoto) errors.push('A foto da loja é obrigatória.');

  if (errors.length) {
    return res.status(400).render('register', {
      title: 'Criar conta',
      errors,
      values,
      professions: await getProfessions(),
      selectedProfessionIds: profSelection.validIds,
      firstAdmin: await firstUserIsAdmin(),
    });
  }

  const role = (await firstUserIsAdmin()) ? 'admin' : 'user';
  const photoUrl = await savePhoto(userPhoto);
  const storePhotoUrl = wantsStore
    ? await savePhoto(storePhoto, { maxPx: PRODUCT_PHOTO_MAX_PX, fit: 'inside' })
    : null;
  const info = await db.prepare(`
    INSERT INTO users (name, phone, photo, password_hash, role, is_provider, is_seeker, is_store,
      profession_id, about, address, neighborhood, city)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    values.name,
    phone.normalized,
    photoUrl,
    hashPassword(password),
    role,
    wantsProvider ? 1 : 0,
    wantsSeeker ? 1 : 0,
    wantsStore ? 1 : 0,
    wantsProvider ? (profSelection.validIds[0] ?? null) : null,
    values.about,
    wantsStore ? values.store_address : values.address,
    wantsStore ? values.store_neighborhood : values.neighborhood,
    wantsStore ? values.store_city : values.city,
  );

  // Vínculo de todas as profissões escolhidas (o prestador pode ter várias).
  if (wantsProvider) await setUserProfessions(info.lastInsertRowid, profSelection.validIds);

  // A loja começa pendente de aprovação do administrador.
  if (wantsStore) {
    const created = await createStoreForUser(info.lastInsertRowid, {
      name: values.store_name,
      description: values.store_description,
      sells: values.store_sells,
      address: values.store_address,
      neighborhood: values.store_neighborhood,
      city: values.store_city,
    }, storePhotoUrl);
    if (!created.ok) {
      console.error('[cadastro de loja] erro ao criar loja:', created.errors);
    }
  }

  req.session.userId = info.lastInsertRowid;
  res.redirect(role === 'admin' ? '/admin' : wantsStore ? '/painel/loja' : '/painel');
});

router.get('/entrar', (req, res) => {
  if (req.user) return res.redirect('/painel');
  res.render('login', { title: 'Entrar', errors: [], values: {}, next: req.query.next || '' });
});

router.post('/entrar', async (req, res) => {
  const phone = normalizePhone(req.body.phone);
  const password = String(req.body.password || '');
  const next = typeof req.body.next === 'string' && req.body.next.startsWith('/') ? req.body.next : '/painel';
  const errors = [];

  if (!phone.ok) errors.push(phone.error);
  if (!password) errors.push('Informe sua senha.');

  if (errors.length) {
    return res.status(400).render('login', {
      title: 'Entrar',
      errors,
      values: { phone: req.body.phone },
      next,
    });
  }

  const user = await db.prepare('SELECT * FROM users WHERE phone = ?').get(phone.normalized);
  if (!user || !verifyPassword(password, user.password_hash)) {
    return res.status(401).render('login', {
      title: 'Entrar',
      errors: ['Telefone ou senha incorretos.'],
      values: { phone: req.body.phone },
      next,
    });
  }

  req.session.userId = user.id;
  res.redirect(next);
});

router.post('/sair', requireAuth, (req, res) => {
  req.session.destroy(() => res.redirect('/'));
});

module.exports = router;
