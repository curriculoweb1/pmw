# PMW Vagas

Plataforma de **prestadores de serviço** e **vagas de trabalho** feita em **Node.js** (Express 5 + EJS), com **SQLite** no ambiente local/testes e **PostgreSQL (Neon)** em produção na Vercel.

- Lista de profissionais **separada por profissão** (começa pela **construção civil**), ordenada pelas **avaliações** — quanto melhor avaliado, mais alto na lista.
- **330 profissões** cadastradas em 16 categorias.
- Vagas publicadas no **painel individual** de cada usuário e **aprovadas manualmente pelo administrador** antes de aparecer no site.
- Página inicial com **um carrossel de vagas para cada profissão**.
- **Fila de pedidos de contratação**: profissionais da profissão recebem o convite da vaga, **sem repetição** (fila processada a cada 60s no servidor local, nas requisições na Vercel e pelo botão no painel admin).
- **Painel de mensagens** individual: respostas de candidaturas e convites de vagas.
- **Lojas parceiras**: o administrador gerencia todas as lojas em `/admin/lojas` (aprovar/recusar, editar dados/endereço, cadastrar/editar/excluir produtos e excluir lojas), e cada responsável tem seu próprio painel de configurações em `/painel/loja`.
- Busca de profissional **por nome ou telefone**.
- Não é possível **se candidatar de novo** até chegar a resposta; prestador **ocupado (trabalhando)** não aparece como opção para novas vagas.
- **Telefone na descrição da vaga é bloqueado** e o tipo de profissional é **obrigatório** antes da descrição.
- Aviso em todas as páginas: a plataforma **apenas conecta** contratante e contratado — **não nos responsabilizamos** por eventuais acordos entre as partes.

---

## Como rodar (local)

Requisitos: **Node.js 22.5+** (usa o módulo nativo `node:sqlite`; testado no Node 22 e 26).

```bash
npm install
npm start
```

Abra **http://localhost:3000**.

- Sem `DATABASE_URL`, o banco é o arquivo `data/pmwvagas.db` (SQLite). Apague-o para recomeçar do zero.
- O **primeiro cadastro criado é o administrador do site** (quem aprova as vagas).
- Modo desenvolvimento com reinício automático: `npm run dev`.
- Fotos de perfil novas ficam guardadas no próprio banco (tabela `photos`) e são servidas em `/fotos/:id`. As fotos antigas em `public/uploads/` continuam funcionando localmente.

### Criar a conta do dono via terminal (local ou site publicado)

```bash
# local (servidor rodando em http://localhost:3000)
node scripts/criar-admin.js "Victor Jhonatan" "63981263444" "SUA_SENHA"

# no site publicado
BASE_URL=https://SEU-PROJETO.vercel.app node scripts/criar-admin.js "Victor Jhonatan" "63981263444" "SUA_SENHA"
```

> Em um banco novo (produção), quem se cadastrar **primeiro** vira administrador. Cadastre o dono logo após o deploy (pelo site ou pelo script acima).

## Testes

21 testes ponta a ponta cobrem cadastro, fotos, aprovação de vagas, candidaturas, fila, ranking, busca, painéis e mensagens:

```bash
npm test
```

## Fluxo do sistema

1. **Cadastro** — obrigatório: **nome, telefone (com DDD) e foto**; prestador escolhe a **profissão**.
2. **Publicar vaga** (painel individual) — escolhe o **tipo de profissional** (obrigatório), depois título e descrição (**telefone não é aceito**).
3. **Aprovação manual** — o administrador aprova/recusa em `/admin`. Aprovada, a vaga vai para a página inicial (carrossel da profissão) e entra na **fila de convites**.
4. **Candidatura** — qualquer visitante vê as vagas; logado, pode se candidatar (exceto ocupados). Sem resposta, não há nova tentativa; recusado, pode tentar de novo.
5. **Resposta** — o contratante aceita/recusa no painel; ao aceitar, a vaga é preenchida e o prestador fica **“trabalhando”** (sai da fila e não aparece para novas vagas).
6. **Conclusão e avaliação** — o contratante marca o serviço como concluído (prestador volta a ficar disponível) e avalia de 1 a 5 estrelas; a nota define o **ranking** da lista.
7. **Mensagens** — tudo chega no painel de mensagens: convites, aceites, recusas e avaliações.

## Estrutura

```
server.js                  # servidor local (porta 3000) + fila automática (60s)
src/app.js                 # montagem do Express + entrypoint serverless (exporta o app)
src/db.js                  # escolhe SQLite (local) ou Postgres (DATABASE_URL)
src/store/sqlite.js        # banco local/testes (node:sqlite)
src/store/postgres.js      # banco de produção (pg) + tradução do SQL
src/data/professions.js    # 330 profissões (construção civil primeiro)
src/services/              # regras: ranking, vagas, candidaturas, fila, busca, fotos
src/routes/                # páginas: auth, home, prestadores, vagas, painel, admin, busca, fotos
src/middleware/            # auth, admin, CSRF, upload de fotos (memória)
views/                     # templates EJS (incluídos no bundle da Vercel)
public/                    # CSS, JS (carrossel), imagens (servidos pela CDN da Vercel)
test/app.test.js           # testes ponta a ponta
scripts/criar-admin.js     # cria a conta do dono via HTTP
vercel.json                # preset Express
```

## Publicar no Git e na Vercel

- Repositório: <https://github.com/curriculoweb1/pmw>
- Projeto Vercel: <https://vercel.com/pmw15/pmw> (produção: <https://pmwvagas.vercel.app>)

### 1. Enviar o código

```bash
git init
git add .
git commit -m "PMW Vagas - primeira versão"
git branch -M main
git remote add origin https://github.com/curriculoweb1/pmw.git
git push -u origin main
```

### 2. Configurar o projeto na Vercel

1. Em **Settings → Git**, conecte o repositório `curriculoweb1/pmw` (branch de produção `main`).
2. Em **Settings → General → Framework Preset**, use **Express** (o `vercel.json` também define `"framework": "express"`). Não é necessário Build Command nem Output Directory.
3. Em **Settings → Environment Variables**, cadastre (para Production e Preview):

| Variável | Valor | Para quê |
|---|---|---|
| `DATABASE_URL` | string de conexão do Postgres (ex.: Neon, com `?sslmode=require`) | banco de produção; as tabelas e as 330 profissões são criadas automaticamente no primeiro acesso |
| `SESSION_SECRET` | frase aleatória longa (ex.: `openssl rand -hex 32`) | assinatura do cookie de sessão |

4. Faça o **Redeploy** (ou faça um novo push) e acesse a URL do projeto.
5. Cadastre o dono **primeiro** (para virar administrador) — pelo site ou com `scripts/criar-admin.js` apontando `BASE_URL` para a URL publicada.

### Como funciona em produção

- **Banco:** com `DATABASE_URL` definida, todo o acesso usa PostgreSQL. Sem ela (local/testes), usa SQLite.
- **Sessões:** ficam na tabela `user_sessions` do Postgres (via `connect-pg-simple`), então o login sobrevive a cold starts e múltiplas instâncias.
- **Fotos:** são gravadas no Postgres (`photos`, BYTEA) e servidas em `/fotos/:id` — o disco da Vercel é somente leitura/efêmero.
- **Fila de convites:** na Vercel não há timer; a fila é processada durante as requisições (no máximo a cada 55s por instância), pelo botão **“Processar fila”** no `/admin` e com trava atômica para não enviar convite duplicado.
- **Views/estáticos:** a Vercel (preset Express) inclui `views/` automaticamente e serve `public/` pela CDN.
- **Aprovação manual:** o `src/app.js` é o entrypoint detectado pela Vercel; `server.js` é usado apenas localmente (`npm start`).

### Variáveis de ambiente

| Variável | Para quê | Padrão |
|---|---|---|
| `DATABASE_URL` | conexão Postgres (produção); ausente = SQLite local | — |
| `SESSION_SECRET` | assinatura do cookie de sessão (obrigatória em produção) | segredo de desenvolvimento |
| `PORT` | porta do servidor local | `3000` |
| `PMW_DB_FILE` | caminho do banco SQLite local | `data/pmwvagas.db` |
| `PMW_DISABLE_QUEUE_TIMER` | `1` desliga a fila automática (usado nos testes) | desligado |

---

**Aviso:** o PMW Vagas apenas ajuda a encontrar profissionais e vagas. Não nos responsabilizamos por qualquer eventualidade entre contratante e contratado.
