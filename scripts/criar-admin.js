// Cria a conta do dono (primeiro usuário = administrador).
// Uso: node scripts/criar-admin.js "Nome" "63981263444" "Senha"
const fs = require('fs');
const path = require('path');

const [, , name, phone, password] = process.argv;
if (!name || !phone || !password) {
  console.error('Uso: node scripts/criar-admin.js "Nome" "63981263444" "Senha"');
  process.exit(1);
}

(async () => {
  const base = process.env.BASE_URL || 'http://localhost:3000';
  const res0 = await fetch(base + '/cadastrar');
  const cookie = res0.headers.get('set-cookie').split(';')[0];
  const html = await res0.text();
  const token = html.match(/name="_csrf" value="([0-9a-f]+)"/)[1];

  const form = new FormData();
  form.set('_csrf', token);
  form.set('name', name);
  form.set('phone', phone);
  form.set('password', password);
  form.set('is_seeker', 'on');
  form.set('about', 'Administrador do PMW Vagas');
  form.set('photo', new Blob([fs.readFileSync(path.join(__dirname, '..', 'public', 'img', 'avatar-padrao.png'))], { type: 'image/png' }), 'avatar.png');

  const r = await fetch(base + '/cadastrar', { method: 'POST', body: form, redirect: 'manual', headers: { cookie } });
  console.log('cadastro:', r.status, '->', r.headers.get('location'));
  const texto = await r.text();
  if (r.status === 302) {
    const adminCookie = r.headers.get('set-cookie').split(';')[0];
    const adm = await fetch(base + '/admin', { headers: { cookie: adminCookie } });
    console.log('acesso ao painel /admin:', adm.status);
  } else if (texto.includes('já está cadastrado')) {
    console.log('conta já existe — seguindo para a verificação de login');
  } else {
    console.log('resposta:', texto.slice(0, 400));
    process.exit(1);
  }

  // Confirma login com telefone + senha
  const res2 = await fetch(base + '/entrar');
  const loginCookie = res2.headers.get('set-cookie').split(';')[0];
  const token2 = (await res2.text()).match(/name="_csrf" value="([0-9a-f]+)"/)[1];
  const body = new URLSearchParams({ _csrf: token2, phone, password });
  const login = await fetch(base + '/entrar', { method: 'POST', body, redirect: 'manual', headers: { cookie: loginCookie } });
  console.log('login com telefone e senha:', login.status, '->', login.headers.get('location'));
})().catch((e) => { console.error('ERRO', e.message); process.exit(1); });
