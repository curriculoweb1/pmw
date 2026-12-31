// Testes de ponta a ponta do PMW Vagas.
// Cada arquivo de teste roda com banco temporário próprio (env PMW_DB_FILE / PMW_UPLOAD_DIR).
const { test, before, after } = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

process.env.PMW_DISABLE_QUEUE_TIMER = '1';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pmw-test-'));
process.env.PMW_DB_FILE = path.join(tmp, 'test.db');
process.env.PMW_DATA_DIR = tmp;
process.env.PMW_UPLOAD_DIR = path.join(tmp, 'uploads');

const { startServer, Client } = require('./helpers');
const { db, getProfessions } = require('../src/db');

let server, base, admin, seeker, provider1, provider2, visitor;

const PHONE = {
  admin: '11999990000',
  seeker: '11988887777',
  p1: '11966665555',
  p2: '11944443333',
};
const PASS = 'senha123';

before(async () => {
  ({ server, base } = await startServer());
  visitor = new Client(base);
  await loadProfessionIds();
});

after(() => {
  server.close();
  db.close();
});

async function loadProfessionIds() {
  // profissões fixas para o teste
  const list = await getProfessions();
  globalThis.pid_pedreiro = list.find((p) => p.name === 'Pedreiro').id;
  globalThis.pid_eletricista = list.find((p) => p.name === 'Eletricista predial').id;
}

test('páginas públicas carregam', async () => {
  for (const path of ['/', '/vagas', '/prestadores', '/lojas', '/buscar', '/entrar', '/cadastrar']) {
    const res = await visitor.request(path);
    assert.equal(res.status, 200, `GET ${path}`);
    const html = await res.text();
    assert.ok(html.includes('PMW Vagas'));
  }
});

test('primeiro cadastro vira administrador', async () => {
  admin = new Client(base);
  const res = await admin.register({ name: 'Dono do Site', phone: PHONE.admin, password: PASS, is_seeker: true });
  assert.equal(res.status, 302);
  assert.match(res.headers.get('location'), /\/admin/);

  const adm = await (await admin.request('/admin')).text();
  assert.ok(adm.includes('Administração do site'));
});

test('cadastro de prestador exige foto, profissão e telefone válido', async () => {
  provider1 = new Client(base);
  // sem profissão
  const bad = await provider1.register({ name: 'Carlos Pedreiro', phone: PHONE.p1, password: PASS, is_provider: true });
  assert.equal(bad.status, 400);
  const badHtml = await bad.text();
  assert.ok(badHtml.includes('Prestadores devem escolher a profissão'));

  // telefone inválido
  const badPhone = await provider1.register({ name: 'Carlos Pedreiro', phone: '123', password: PASS, is_provider: true, profession_id: pid_pedreiro });
  assert.equal(badPhone.status, 400);

  // correto
  const ok = await provider1.register({ name: 'Carlos Pedreiro', phone: PHONE.p1, password: PASS, is_provider: true, is_seeker: false, profession_id: pid_pedreiro });
  assert.equal(ok.status, 302);
  assert.match(ok.headers.get('location'), /\/painel/);
});

test('cadastro de contratante e segundo prestador', async () => {
  seeker = new Client(base);
  const res = await seeker.register({ name: 'Marta Contratante', phone: PHONE.seeker, password: PASS, is_seeker: true });
  assert.equal(res.status, 302);

  provider2 = new Client(base);
  const res2 = await provider2.register({ name: 'Tião Alvenaria', phone: PHONE.p2, password: PASS, is_provider: true, profession_id: pid_pedreiro });
  assert.equal(res2.status, 302);
});

test('criação de vaga: profissão obrigatória antes da descrição', async () => {
  const res = await seeker.post('/painel/vagas', { profession_id: '', title: 'Preciso de um pedreiro', description: 'Obra residencial, necessidade de levantar parede de 20m² no quintal.' });
  assert.equal(res.status, 400);
  const html = await res.text();
  assert.ok(html.includes('Escolha o tipo de profissional'));
});

test('criação de vaga: telefone na descrição é bloqueado', async () => {
  const comTelefone = 'Meu contato é 11912345678, obra no quintal, parede de 20m².';
  const res = await seeker.post('/painel/vagas', { profession_id: pid_pedreiro, title: 'Pedreiro para obra', description: comTelefone });
  assert.equal(res.status, 400);
  assert.ok((await res.text()).toLowerCase().includes('não é permitido colocar número de telefone'));

  const comEspacos = 'Ligar no 11 9 1234 5678 para combinar.';
  const res2 = await seeker.post('/painel/vagas', { profession_id: pid_pedreiro, title: 'Pedreiro urgente', description: comEspacos });
  assert.equal(res2.status, 400);
});

test('vaga criada entra em aprovação (não aparece publicada)', async () => {
  const res = await seeker.post('/painel/vagas', {
    profession_id: pid_pedreiro,
    title: 'Pedreiro para levantar parede',
    description: 'Obra residencial: levantar parede de 20m², material no local, região centro.',
  });
  assert.equal(res.status, 302);

  globalThis.vaga1 = db.prepare("SELECT id FROM vacancies WHERE title = 'Pedreiro para levantar parede'").get().id;
  const v = db.prepare('SELECT * FROM vacancies WHERE id = ?').get(vaga1);
  assert.equal(v.status, 'pending');

  const home = await (await visitor.request('/')).text();
  assert.ok(!home.includes('Pedreiro para levantar parede'));
});

test('usuário comum NÃO aprova vagas; admin aprova e publica', async () => {
  const denied = await seeker.post(`/admin/vagas/${vaga1}/decisao`, { decision: 'approve' });
  assert.equal(denied.status, 403);

  const res = await admin.post(`/admin/vagas/${vaga1}/decisao`, { decision: 'approve' });
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT status FROM vacancies WHERE id = ?').get(vaga1).status, 'approved');

  const home = await (await visitor.request('/')).text();
  assert.ok(home.includes('Pedreiro para levantar parede'));
  assert.ok(home.includes('carousel')); // carrossel por profissão
});

test('visitante vê vagas, mas só logado se candidata', async () => {
  const detail = await visitor.request(`/vaga/${vaga1}`);
  assert.equal(detail.status, 200);
  const html = await detail.text();
  assert.ok(html.includes('Entrar')); // CTA de login

  const anon = await visitor.request(`/vaga/${vaga1}/candidatar`, {
    method: 'POST',
    form: new URLSearchParams({ _csrf: 'x' }),
  });
  assert.ok([302, 401, 403].includes(anon.status));

  // painel e admin exigem login / papel de admin
  const painel = await visitor.request('/painel');
  assert.equal(painel.status, 302);
  const adminArea = await visitor.request('/admin');
  assert.equal(adminArea.status, 302);
});

test('prestador se candidata e não pode repetir até a resposta', async () => {
  const res = await provider1.post(`/vaga/${vaga1}/candidatar`, {});
  assert.equal(res.status, 302);

  const app = db.prepare('SELECT * FROM applications WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id);
  assert.equal(app.status, 'pending');

  // repetição bloqueada
  const again = await provider1.post(`/vaga/${vaga1}/candidatar`, {});
  assert.equal(again.status, 400);
  assert.ok((await again.text()).includes('resposta ainda não chegou'));
});

test('fila de contratação envia convites sem repetir e pula candidatos', async () => {
  const { processQueue } = require('../src/services/queue');
  // vaga1 já aprovada e com candidatura do provider1 → o convite para ele deve ser pulado
  const r = await processQueue(50);
  assert.ok(r.sent >= 1); // provider2 (pedreiro disponível) recebe convite
  const p1 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id;
  const p2 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p2).id;

  const q1 = db.prepare('SELECT status FROM outreach_queue WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, p1);
  const q2 = db.prepare('SELECT status FROM outreach_queue WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, p2);
  assert.equal(q1.status, 'skipped'); // já se candidatou
  assert.equal(q2.status, 'sent');

  // sem repetição: processar de novo não envia duplicado
  const r2 = await processQueue(50);
  const msgs = db.prepare("SELECT COUNT(*) c FROM messages WHERE receiver_id = ? AND vacancy_id = ? AND type = 'invitation'").get(p2, vaga1).c;
  assert.equal(msgs, 1);
  assert.ok(r2.sent === 0);
});

test('recusa libera nova candidatura (resposta chegou)', async () => {
  const appId = db.prepare('SELECT id FROM applications WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id).id;
  const res = await seeker.post(`/painel/candidaturas/${appId}/decisao`, { decision: 'reject', reason: 'Escolhi outro perfil' });
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT status FROM applications WHERE id = ?').get(appId).status, 'rejected');

  // agora pode se candidatar de novo
  const re = await provider1.post(`/vaga/${vaga1}/candidatar`, {});
  assert.equal(re.status, 302);
  const app = db.prepare('SELECT * FROM applications WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id);
  assert.equal(app.status, 'pending');
});

test('aceitar candidatura: vaga preenche, prestador fica "trabalhando" e não pode se candidatar', async () => {
  const p1 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id;
  const appId = db.prepare('SELECT id FROM applications WHERE vacancy_id = ? AND provider_id = ?').get(vaga1, p1).id;

  // segunda vaga (também de pedreiro) para testar bloqueio depois de ocupado
  await seeker.post('/painel/vagas', {
    profession_id: pid_pedreiro,
    title: 'Pedreiro para reforma de calçada',
    description: 'Reforma de calçada de 30m², assentamento de piso intertravado, bairro jardim.',
  });
  const vaga2 = db.prepare("SELECT id FROM vacancies WHERE title = 'Pedreiro para reforma de calçada'").get().id;
  globalThis.vaga2 = vaga2;
  await admin.post(`/admin/vagas/${vaga2}/decisao`, { decision: 'approve' });

  const res = await seeker.post(`/painel/candidaturas/${appId}/decisao`, { decision: 'accept' });
  assert.equal(res.status, 302);

  assert.equal(db.prepare('SELECT status FROM vacancies WHERE id = ?').get(vaga1).status, 'filled');
  assert.equal(db.prepare('SELECT is_available FROM users WHERE id = ?').get(p1).is_available, 0);

  // ocupado: não pode se candidatar a outra vaga
  const blocked = await provider1.post(`/vaga/${vaga2}/candidatar`, {});
  assert.equal(blocked.status, 400);
  assert.ok((await blocked.text()).includes('trabalhando'));

  // outras candidaturas pendentes da vaga1 foram recusadas automaticamente
  const others = db.prepare("SELECT COUNT(*) c FROM applications WHERE vacancy_id = ? AND status = 'pending'").get(vaga1).c;
  assert.equal(others, 0);
});

test('fila pula prestador ocupado', async () => {
  const { processQueue } = require('../src/services/queue');
  const p1 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id;
  await processQueue(50);
  const q = db.prepare('SELECT status FROM outreach_queue WHERE vacancy_id = ? AND provider_id = ?').get(vaga2, p1);
  assert.equal(q.status, 'skipped');
});

test('concluir serviço devolve disponibilidade; avaliação alimenta ranking', async () => {
  const p1 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p1).id;
  const appId = db.prepare("SELECT id FROM applications WHERE vacancy_id = ? AND provider_id = ? AND status = 'accepted'").get(vaga1, p1).id;

  const done = await seeker.post(`/painel/candidaturas/${appId}/concluir`, {});
  assert.equal(done.status, 302);
  assert.equal(db.prepare('SELECT is_available FROM users WHERE id = ?').get(p1).is_available, 1);

  const rev = await seeker.post(`/painel/candidaturas/${appId}/avaliar`, { rating: 5 });
  assert.equal(rev.status, 302);
  assert.equal(db.prepare('SELECT comment FROM reviews WHERE vacancy_id = ? AND reviewer_id = ?').get(vaga1, db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.seeker).id).comment, '');

  // avaliação duplicada é bloqueada
  const rev2 = await seeker.post(`/painel/candidaturas/${appId}/avaliar`, { rating: 4 });
  assert.equal(rev2.status, 400);

  // ranking: Carlos deve aparecer com nota 5
  const { getRankedProviders } = require('../src/services/ranking');
  const rank = await getRankedProviders(pid_pedreiro);
  assert.equal(rank[0].id, p1);
  assert.equal(Math.round(rank[0].avg_rating), 5);
});

test('busca por nome e por telefone encontra o profissional', async () => {
  const byName = await seeker.request('/buscar?q=Carlos');
  const html = await byName.text();
  assert.ok(html.includes('Carlos Pedreiro'));

  const byPhone = await seeker.request('/buscar?q=11966665555');
  const html2 = await byPhone.text();
  assert.ok(html2.includes('Carlos Pedreiro'));
  assert.ok(html2.includes('11) 96666-5555')); // telefone visível para logados
});

test('painel de mensagens mostra convite e resposta', async () => {
  const p2 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p2).id;
  const c2 = new Client(base);
  await c2.login(PHONE.p2, PASS);
  const html = await (await c2.request('/painel/mensagens')).text();
  assert.ok(html.includes('Convite de vaga'));
  assert.ok(html.includes('Vaga para você'));

  const c1 = new Client(base);
  await c1.login(PHONE.p1, PASS);
  const html2 = await (await c1.request('/painel/mensagens')).text();
  assert.ok(html2.includes('ACEITA') || html2.includes('concluído'));
});

test('profissões semeadas: 200+ e construção civil primeiro', async () => {
  const list = await getProfessions();
  assert.ok(list.length >= 200, `esperado >= 200 profissões, veio ${list.length}`);
  assert.equal(list[0].category, 'Construção Civil');
});

test('foto de perfil fica salva no banco e é servida em /fotos/:id', async () => {
  const p1 = db.prepare('SELECT photo FROM users WHERE phone = ?').get(PHONE.p1);
  assert.match(p1.photo, /^\/fotos\/\d+$/);

  const res = await visitor.request(p1.photo);
  assert.equal(res.status, 200);
  // A imagem é otimizada (256px, WEBP) antes de ir para o banco.
  assert.equal(res.headers.get('content-type'), 'image/webp');
  assert.match(res.headers.get('cache-control') || '', /immutable/);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.ok(bytes.length > 0);
  assert.equal(bytes.toString('ascii', 0, 4), 'RIFF');
  assert.equal(bytes.toString('ascii', 8, 12), 'WEBP');

  const missing = await visitor.request('/fotos/999999');
  assert.equal(missing.status, 404);

  // arquivo com conteúdo que não é imagem é rejeitado
  const fakePng = new Blob([Buffer.from('nao sou uma imagem')], { type: 'image/png' });
  const form = new FormData();
  form.set('_csrf', await visitor.csrf('/cadastrar'));
  form.set('name', 'Foto Falsa');
  form.set('phone', '11955554444');
  form.set('password', PASS);
  form.set('is_seeker', 'on');
  form.set('photo', fakePng, 'falsa.png');
  const bad = await visitor.request('/cadastrar', { method: 'POST', form });
  assert.equal(bad.status, 400);
  assert.ok((await bad.text()).includes('Formato de foto inválido'));
});

test('links compartilhados têm foto e descrição (Open Graph)', async () => {
  // Página inicial: cartão padrão com imagem do site e descrição.
  const home = await (await visitor.request('/')).text();
  assert.ok(home.includes('property="og:title"'));
  assert.ok(home.includes('property="og:description"'));
  assert.ok(home.includes('property="og:image"'));
  assert.ok(home.includes('name="twitter:card"'));
  assert.ok(home.includes(`${base}/img/share.jpg`));

  const image = await visitor.request('/img/share.jpg');
  assert.equal(image.status, 200);
  assert.equal(image.headers.get('content-type'), 'image/jpeg');

  // Vaga: a prévia usa a foto do contratante e a descrição da vaga.
  const seekerPhoto = db.prepare('SELECT photo FROM users WHERE phone = ?').get(PHONE.seeker).photo;
  const detail = await (await visitor.request(`/vaga/${vaga1}`)).text();
  assert.ok(detail.includes(`property="og:image" content="${base}${seekerPhoto}"`));
  assert.ok(detail.includes('property="og:description"'));
  assert.ok(detail.includes('levantar parede de 20m²'));
  assert.ok(detail.includes('Pedreiro para levantar parede'));
});

test('painel individual carrega para contratante e prestador', async () => {
  const r1 = await seeker.request('/painel');
  assert.equal(r1.status, 200);
  const h1 = await r1.text();
  assert.ok(h1.includes('Publicar nova vaga'));
  assert.ok(h1.includes('Minhas vagas'));

  const r2 = await provider1.request('/painel');
  assert.equal(r2.status, 200);
  const h2 = await r2.text();
  assert.ok(h2.includes('Minhas candidaturas'));
});

test('login com telefone e senha', async () => {
  const c = new Client(base);
  const bad = await c.login(PHONE.seeker, 'errada');
  assert.equal(bad.status, 401);
  const ok = await c.login(PHONE.seeker, PASS);
  assert.equal(ok.status, 302);
});

test('avaliações não têm comentário', async () => {
  const tpl = fs.readFileSync(path.join(__dirname, '..', 'views', 'partials', 'provider_actions.ejs'), 'utf8');
  assert.ok(!tpl.includes('name="comment"'));

  const p2 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p2).id;
  // Mesmo que alguém envie comment no POST, ele é ignorado.
  const res = await admin.post(`/prestadores/${p2}/avaliar`, { rating: 4, comment: 'Não deve aparecer' });
  assert.equal(res.status, 302);

  const review = db.prepare('SELECT rating, comment FROM reviews WHERE reviewer_id = ? AND reviewee_id = ? AND vacancy_id IS NULL')
    .get(db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.admin).id, p2);
  assert.equal(review.rating, 4);
  assert.equal(review.comment, '');

  const msg = db.prepare("SELECT body FROM messages WHERE type = 'review' AND receiver_id = ? ORDER BY id DESC LIMIT 1").get(p2);
  assert.ok(!msg.body.includes('Comentário'));
});

test('painel adm revisa candidaturas e é distinto do painel do usuário', async () => {
  const admHtml = await (await admin.request('/admin')).text();
  assert.ok(admHtml.includes('Painel exclusivo do administrador'));
  assert.ok(admHtml.includes('Candidaturas para revisar'));
  assert.ok(admHtml.includes('Todas as mensagens dos usuários'));
  assert.ok(admHtml.includes('Excluir usuário'));

  const userHtml = await (await seeker.request('/painel')).text();
  assert.ok(userHtml.includes('Publicar nova vaga'));
  assert.ok(!userHtml.includes('Administração do site'));
  assert.ok(!userHtml.includes('Candidaturas para revisar'));

  const p2 = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.p2).id;
  const apply = await provider2.post(`/vaga/${vaga2}/candidatar`, {});
  assert.equal(apply.status, 302);
  const appId = db.prepare('SELECT id FROM applications WHERE vacancy_id = ? AND provider_id = ?').get(vaga2, p2).id;

  const denied = await seeker.post(`/admin/candidaturas/${appId}/decisao`, { decision: 'accept' });
  assert.equal(denied.status, 403);

  const res = await admin.post(`/admin/candidaturas/${appId}/decisao`, { decision: 'accept' });
  assert.equal(res.status, 302);
  assert.equal(db.prepare('SELECT status FROM applications WHERE id = ?').get(appId).status, 'accepted');
  assert.equal(db.prepare('SELECT status FROM vacancies WHERE id = ?').get(vaga2).status, 'filled');
  assert.equal(db.prepare('SELECT is_available FROM users WHERE id = ?').get(p2).is_available, 0);
});

test('admin pode excluir qualquer usuário cadastrado, menos a própria conta', async () => {
  const extra = new Client(base);
  const reg = await extra.register({ name: 'Usuario Para Excluir', phone: '11933332222', password: PASS, is_seeker: true });
  assert.equal(reg.status, 302);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('11933332222').id;

  const selfId = db.prepare('SELECT id FROM users WHERE phone = ?').get(PHONE.admin).id;
  const self = await admin.post(`/admin/usuarios/${selfId}/excluir`, {});
  assert.equal(self.status, 302);
  assert.match(self.headers.get('location'), /msg=usuario-proprio/);
  assert.ok(db.prepare('SELECT id FROM users WHERE id = ?').get(selfId));

  const del = await admin.post(`/admin/usuarios/${uid}/excluir`, {});
  assert.equal(del.status, 302);
  assert.match(del.headers.get('location'), /msg=usuario-excluido/);
  assert.equal(db.prepare('SELECT id FROM users WHERE id = ?').get(uid), undefined);

  const denied = await seeker.post(`/admin/usuarios/${uid}/excluir`, {});
  assert.equal(denied.status, 403);
});

test('rodapé atribui direitos a Victor Jhonatan em todas as páginas', async () => {
  for (const p of ['/', '/vagas', '/prestadores', '/buscar', '/entrar', '/cadastrar', '/painel', '/admin', '/admin/mensagens']) {
    const client = ['/painel', '/admin', '/admin/mensagens'].includes(p) ? admin : visitor;
    const html = await (await client.request(p)).text();
    assert.ok(html.includes('Victor Jhonatan'), `rodapé em ${p}`);
  }
});

/* ---------- Lojas parceiras ---------- */

let storeCentro, storeVila, storeOutra, storeCentroId, storeVilaId, storeOutraId;

test('prestador pode informar endereço opcional no cadastro', async () => {
  const p = new Client(base);
  const res = await p.register({
    name: 'Prestador Com Endereco', phone: '11977776666', password: PASS,
    is_provider: true, profession_id: pid_pedreiro,
    address: 'Rua A, 10', neighborhood: 'Centro', city: 'São Paulo',
  });
  assert.equal(res.status, 302);
  const u = db.prepare('SELECT address, neighborhood, city FROM users WHERE phone = ?').get('11977776666');
  assert.equal(u.neighborhood, 'Centro');
  assert.equal(u.city, 'São Paulo');
});

test('cadastro de loja exige endereço e bairro e é perfil exclusivo', async () => {
  storeCentro = new Client(base);
  const bad = await storeCentro.register({
    name: 'Loja Sem Endereco', phone: '11922221111', password: PASS, is_store: true,
    store_name: 'Loja Sem Endereco',
  });
  assert.equal(bad.status, 400);
  assert.ok((await bad.text()).includes('Informe o endereço da loja'));
  assert.equal(db.prepare('SELECT id FROM users WHERE phone = ?').get('11922221111'), undefined);

  const ok = await storeCentro.register({
    name: 'Dona Loja', phone: '11922221111', password: PASS,
    is_provider: true, is_seeker: true, is_store: true, // perfis exclusivos: loja vence
    store_name: 'Loja do Centro', store_description: 'Materiais e ferramentas',
    store_sells: 'Ferramentas', store_address: 'Rua Central, 100',
    store_neighborhood: 'Centro', store_city: 'São Paulo',
  });
  assert.equal(ok.status, 302);
  assert.match(ok.headers.get('location'), /\/painel\/loja/);
  const u = db.prepare('SELECT * FROM users WHERE phone = ?').get('11922221111');
  assert.equal(u.is_store, 1);
  assert.equal(u.is_provider, 0);
  assert.equal(u.is_seeker, 0);
  storeCentroId = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(u.id).id;
  assert.equal(db.prepare('SELECT status FROM stores WHERE id = ?').get(storeCentroId).status, 'pending');
});

test('loja pendente não aparece na vitrine; admin aprova e publica', async () => {
  const before = await (await visitor.request('/lojas')).text();
  assert.ok(!before.includes('Loja do Centro'));

  const denied = await storeCentro.post(`/admin/lojas/${storeCentroId}/decisao`, { decision: 'approve' });
  assert.equal(denied.status, 403);

  const ok = await admin.post(`/admin/lojas/${storeCentroId}/decisao`, { decision: 'approve' });
  assert.equal(ok.status, 302);
  assert.equal(db.prepare('SELECT status FROM stores WHERE id = ?').get(storeCentroId).status, 'approved');

  const after = await (await visitor.request('/lojas')).text();
  assert.ok(after.includes('Loja do Centro'));
});

test('painel da loja edita dados e cadastra/edita/exclui produtos sem venda', async () => {
  const panel = await storeCentro.request('/painel/loja');
  assert.equal(panel.status, 200);
  const html = await panel.text();
  assert.ok(html.includes('Painel da loja'));
  assert.ok(html.includes('Produtos cadastrados'));
  assert.ok(!html.includes('Finalizar compra'));

  // /painel do usuário redireciona para o painel da loja
  const redir = await storeCentro.request('/painel');
  assert.equal(redir.status, 302);
  assert.match(redir.headers.get('location'), /\/painel\/loja/);

  // conta sem loja não acessa o painel de loja
  const blocked = await seeker.request('/painel/loja');
  assert.equal(blocked.status, 403);

  const edit = await storeCentro.post('/painel/loja/dados', {
    name: 'Loja do Centro', description: 'Descrição atualizada', sells: 'Ferramentas e cimento',
    address: 'Rua Central, 100', neighborhood: 'Centro', city: 'São Paulo',
  });
  assert.equal(edit.status, 302);
  assert.equal(db.prepare('SELECT description FROM stores WHERE id = ?').get(storeCentroId).description, 'Descrição atualizada');

  const add = await storeCentro.post('/painel/loja/produtos', {
    name: 'Cimento 50kg', description: 'Saco de 50 kg', price: '32.90', stock: '15',
  });
  assert.equal(add.status, 302);
  const prod = db.prepare('SELECT * FROM store_products WHERE store_id = ?').get(storeCentroId);
  assert.equal(prod.name, 'Cimento 50kg');
  assert.equal(prod.price, 32.9);
  assert.equal(prod.stock, 15);

  const detail = await (await visitor.request('/lojas/loja-do-centro')).text();
  assert.ok(detail.includes('Cimento 50kg'));
  assert.ok(detail.includes('15 em estoque'));

  const upd = await storeCentro.post(`/painel/loja/produtos/${prod.id}/editar`, {
    name: 'Cimento 50kg', description: 'Saco de 50 kg', price: '34.90', stock: '8',
  });
  assert.equal(upd.status, 302);
  assert.equal(db.prepare('SELECT stock FROM store_products WHERE id = ?').get(prod.id).stock, 8);

  const del = await storeCentro.post(`/painel/loja/produtos/${prod.id}/excluir`, {});
  assert.equal(del.status, 302);
  assert.equal(db.prepare('SELECT id FROM store_products WHERE id = ?').get(prod.id), undefined);
});

test('vitrine classifica lojas por bairro e depois pelas mais próximas', async () => {
  storeVila = new Client(base);
  const r1 = await storeVila.register({
    name: 'Loja da Vila', phone: '11922223333', password: PASS, is_store: true,
    store_name: 'Loja da Vila Mariana', store_address: 'Rua Vila, 20',
    store_neighborhood: 'Vila Mariana', store_city: 'São Paulo',
  });
  assert.equal(r1.status, 302);
  storeVilaId = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(db.prepare('SELECT id FROM users WHERE phone = ?').get('11922223333').id).id;
  assert.equal((await admin.post(`/admin/lojas/${storeVilaId}/decisao`, { decision: 'approve' })).status, 302);

  storeOutra = new Client(base);
  const r2 = await storeOutra.register({
    name: 'Loja de Outra Cidade', phone: '11922224444', password: PASS, is_store: true,
    store_name: 'Loja do Rio', store_address: 'Av. Rio, 50',
    store_neighborhood: 'Copacabana', store_city: 'Rio de Janeiro',
  });
  assert.equal(r2.status, 302);
  storeOutraId = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(db.prepare('SELECT id FROM users WHERE phone = ?').get('11922224444').id).id;
  assert.equal((await admin.post(`/admin/lojas/${storeOutraId}/decisao`, { decision: 'approve' })).status, 302);

  // Visitante informa bairro Centro + cidade São Paulo
  const html = await (await visitor.request('/lojas?bairro=Centro&cidade=S%C3%A3o%20Paulo')).text();
  const iCentro = html.indexOf('Lojas do seu bairro');
  const iProximas = html.indexOf('Lojas próximas');
  const iOutras = html.indexOf('Outras lojas');
  assert.ok(iCentro > 0 && iProximas > iCentro && iOutras > iProximas);
  assert.ok(html.slice(iCentro, iProximas).includes('Loja do Centro'));
  assert.ok(html.slice(iProximas, iOutras).includes('Loja da Vila Mariana'));
  assert.ok(html.slice(iOutras).includes('Loja do Rio'));

  // Bairro sem loja: mostra aviso + lojas mais próximas primeiro
  const none = await (await visitor.request('/lojas?bairro=BairroInexistente&cidade=S%C3%A3o%20Paulo')).text();
  assert.ok(none.includes('Ainda não há lojas aprovadas em'));
  assert.ok(none.includes('Lojas próximas'));
});

test('exclusão de usuário loja remove loja e produtos em cascata', async () => {
  const extra = new Client(base);
  const reg = await extra.register({
    name: 'Loja Temporaria', phone: '11922225555', password: PASS, is_store: true,
    store_name: 'Loja Temporaria', store_address: 'Rua Temp, 1',
    store_neighborhood: 'Centro', store_city: 'São Paulo',
  });
  assert.equal(reg.status, 302);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('11922225555').id;
  const sid = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(uid).id;
  assert.equal((await extra.post('/painel/loja/produtos', { name: 'Item', price: '1', stock: '1' })).status, 302);
  const del = await admin.post(`/admin/usuarios/${uid}/excluir`, {});
  assert.equal(del.status, 302);
  assert.equal(db.prepare('SELECT id FROM stores WHERE id = ?').get(sid), undefined);
});

test('admin gerencia todas as lojas: lista, configura dados e produtos, aprova e exclui', async () => {
  const owner = new Client(base);
  const reg = await owner.register({
    name: 'Dono Gerenciado', phone: '11922226666', password: PASS, is_store: true,
    store_name: 'Loja Gerenciada', store_description: 'Inicial',
    store_address: 'Rua Um, 10', store_neighborhood: 'Centro', store_city: 'São Paulo',
  });
  assert.equal(reg.status, 302);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('11922226666').id;
  const sid = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(uid).id;

  // Lista e configuração completa só para o administrador
  assert.equal((await storeCentro.request('/admin/lojas')).status, 403);
  const list = await (await admin.request('/admin/lojas')).text();
  assert.ok(list.includes('Administração de lojas'));
  assert.ok(list.includes('Loja Gerenciada'));
  const editPage = await (await admin.request(`/admin/lojas/${sid}`)).text();
  assert.ok(editPage.includes('Configurações da loja'));

  // Admin edita dados/endereço de qualquer loja e sincroniza a conta do dono
  const edit = await admin.post(`/admin/lojas/${sid}/dados`, {
    name: 'Loja Gerenciada Editada', description: 'Editada pelo admin', sells: 'Tijolos',
    address: 'Rua Dois, 20', neighborhood: 'Vila Mariana', city: 'São Paulo',
  });
  assert.equal(edit.status, 302);
  assert.equal(db.prepare('SELECT name, description, neighborhood FROM stores WHERE id = ?').get(sid).description, 'Editada pelo admin');
  assert.equal(db.prepare('SELECT neighborhood FROM users WHERE id = ?').get(uid).neighborhood, 'Vila Mariana');

  // Admin cadastra, edita e exclui produto da loja de outro usuário
  assert.equal((await admin.post(`/admin/lojas/${sid}/produtos`, {
    name: 'Tijolo Baiano', description: 'Caixa com 100', price: '12.50', stock: '30',
  })).status, 302);
  const prod = db.prepare('SELECT * FROM store_products WHERE store_id = ?').get(sid);
  assert.equal(prod.name, 'Tijolo Baiano');
  assert.equal((await admin.post(`/admin/lojas/${sid}/produtos/${prod.id}/editar`, {
    name: 'Tijolo Baiano', description: 'Caixa com 100', price: '13.00', stock: '25',
  })).status, 302);
  assert.equal(db.prepare('SELECT stock FROM store_products WHERE id = ?').get(prod.id).stock, 25);
  assert.equal((await admin.post(`/admin/lojas/${sid}/produtos/${prod.id}/excluir`, {})).status, 302);
  assert.equal(db.prepare('SELECT id FROM store_products WHERE id = ?').get(prod.id), undefined);

  // Admin aprova e depois exclui a loja (conta do responsável permanece, sem perfil de loja)
  assert.equal((await admin.post(`/admin/lojas/${sid}/decisao`, { decision: 'approve' })).status, 302);
  assert.equal(db.prepare('SELECT status FROM stores WHERE id = ?').get(sid).status, 'approved');
  assert.equal((await admin.post(`/admin/lojas/${sid}/excluir`, {})).status, 302);
  assert.equal(db.prepare('SELECT id FROM stores WHERE id = ?').get(sid), undefined);
  assert.equal(db.prepare('SELECT is_store FROM users WHERE id = ?').get(uid).is_store, 0);
  assert.equal((await owner.request('/painel/loja')).status, 403);
});

test('loja recusada volta para análise ao salvar configurações no painel do dono', async () => {
  const owner = new Client(base);
  assert.equal((await owner.register({
    name: 'Dono Recusado', phone: '11922227777', password: PASS, is_store: true,
    store_name: 'Loja Recusada', store_address: 'Rua Três, 30',
    store_neighborhood: 'Centro', store_city: 'São Paulo',
  })).status, 302);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('11922227777').id;
  const sid = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(uid).id;

  assert.equal((await admin.post(`/admin/lojas/${sid}/decisao`, {
    decision: 'reject', reason: 'Endereço incompleto',
  })).status, 302);
  const panel = await (await owner.request('/painel/loja')).text();
  assert.ok(panel.includes('Endereço incompleto'));
  assert.ok(panel.includes('Configurações da loja'));

  const save = await owner.post('/painel/loja/dados', {
    name: 'Loja Recusada', description: 'Corrigida', sells: '',
    address: 'Rua Três, 300', neighborhood: 'Centro', city: 'São Paulo',
  });
  assert.equal(save.status, 302);
  const row = db.prepare('SELECT status, rejection_reason FROM stores WHERE id = ?').get(sid);
  assert.equal(row.status, 'pending');
  assert.equal(row.rejection_reason, '');
});

test('fotos de loja e produto: cadastro obrigatório, painéis, vitrine e limpeza de órfãs', async () => {
  const owner = new Client(base);
  const baseFields = {
    name: 'Dono Com Fotos', phone: '11922228888', password: PASS, is_store: true,
    store_name: 'Loja Com Fotos', store_description: 'Com fotos no catálogo',
    store_address: 'Rua Foto, 10', store_neighborhood: 'Centro', store_city: 'São Paulo',
  };

  // Loja sem foto não pode ser cadastrada
  const bad = await owner.register({ ...baseFields, store_photo: null });
  assert.equal(bad.status, 400);
  assert.ok((await bad.text()).includes('A foto da loja é obrigatória'));

  const reg = await owner.register(baseFields);
  assert.equal(reg.status, 302);
  const uid = db.prepare('SELECT id FROM users WHERE phone = ?').get('11922228888').id;
  const sid = db.prepare('SELECT id FROM stores WHERE user_id = ?').get(uid).id;
  const firstPhoto = db.prepare('SELECT photo_url FROM stores WHERE id = ?').get(sid).photo_url;
  assert.match(firstPhoto, /^\/fotos\/\d+$/);
  const photoRes = await visitor.request(firstPhoto);
  assert.equal(photoRes.status, 200);
  assert.equal(photoRes.headers.get('content-type'), 'image/webp');

  // Dono troca a foto da loja no painel; a foto antiga é apagada do banco
  const updStore = await owner.postPhoto('/painel/loja/dados', {
    name: 'Loja Com Fotos', description: 'Com fotos no catálogo', sells: 'Tijolos',
    address: 'Rua Foto, 10', neighborhood: 'Centro', city: 'São Paulo',
  });
  assert.equal(updStore.status, 302);
  const storePhoto = db.prepare('SELECT photo_url FROM stores WHERE id = ?').get(sid).photo_url;
  assert.notEqual(storePhoto, firstPhoto);
  assert.equal(db.prepare('SELECT id FROM photos WHERE id = ?').get(Number(firstPhoto.split('/').pop())), undefined);
  assert.equal((await visitor.request(storePhoto)).status, 200);

  // Dono cadastra produto com foto
  assert.equal((await owner.postPhoto('/painel/loja/produtos', {
    name: 'Bloco de Concreto', description: '14x19x39', price: '4.50', stock: '100',
  })).status, 302);
  const prod = db.prepare('SELECT * FROM store_products WHERE store_id = ?').get(sid);
  assert.match(prod.photo_url, /^\/fotos\/\d+$/);
  assert.equal((await visitor.request(prod.photo_url)).headers.get('content-type'), 'image/webp');

  // Depois de aprovada, a vitrine e a página da loja exibem as fotos
  assert.equal((await admin.post(`/admin/lojas/${sid}/decisao`, { decision: 'approve' })).status, 302);
  const vitrine = await (await visitor.request('/lojas?bairro=Centro')).text();
  assert.ok(vitrine.includes(`src="${storePhoto}"`));
  const page = await (await visitor.request('/lojas/loja-com-fotos')).text();
  assert.ok(page.includes(`src="${storePhoto}"`));
  assert.ok(page.includes('class="product-photo"'));
  assert.ok(page.includes(`src="${prod.photo_url}"`));

  // Admin troca a foto do produto e remove a foto da loja
  assert.equal((await admin.postPhoto(`/admin/lojas/${sid}/produtos/${prod.id}/editar`, {
    name: 'Bloco de Concreto', description: '14x19x39', price: '4.50', stock: '90',
  })).status, 302);
  const prodPhoto = db.prepare('SELECT photo_url FROM store_products WHERE id = ?').get(prod.id).photo_url;
  assert.notEqual(prodPhoto, prod.photo_url);
  assert.equal(db.prepare('SELECT id FROM photos WHERE id = ?').get(Number(prod.photo_url.split('/').pop())), undefined);

  assert.equal((await admin.postPhoto(`/admin/lojas/${sid}/dados`, {
    name: 'Loja Com Fotos', description: 'Sem foto', sells: 'Tijolos',
    address: 'Rua Foto, 10', neighborhood: 'Centro', city: 'São Paulo', remove_photo: '1',
  })).status, 302);
  assert.equal(db.prepare('SELECT photo_url FROM stores WHERE id = ?').get(sid).photo_url, null);
  assert.equal(db.prepare('SELECT id FROM photos WHERE id = ?').get(Number(storePhoto.split('/').pop())), undefined);

  // Excluir o produto também apaga a foto órfã
  assert.equal((await admin.post(`/admin/lojas/${sid}/produtos/${prod.id}/excluir`, {})).status, 302);
  assert.equal(db.prepare('SELECT id FROM photos WHERE id = ?').get(Number(prodPhoto.split('/').pop())), undefined);
});
