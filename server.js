// PMW Vagas — servidor principal (local).
// Uso: npm start  (ou npm run dev)
// Na Vercel o entrypoint é src/app.js (preset Express), não este arquivo.
const app = require('./src/app');
const { DB_KIND, ready } = require('./src/db');
const { processQueue } = require('./src/services/queue');

const PORT = Number(process.env.PORT || 3000);

(async () => {
  // Com Postgres, espera a criação/verificação das tabelas antes de servir.
  if (ready) await ready;

  // Fila de pedidos de contratação roda automaticamente a cada 60 s
  // (também pode ser disparada pelo botão no painel do administrador).
  if (!process.env.PMW_DISABLE_QUEUE_TIMER) {
    setInterval(async () => {
      try {
        const r = await processQueue(10);
        if (r.sent || r.skipped) {
          console.log(`[fila] enviados: ${r.sent} | pulados: ${r.skipped} | restantes: ${r.remaining}`);
        }
      } catch (e) {
        console.error('[fila] erro:', e.message);
      }
    }, 60_000).unref();
  }

  app.listen(PORT, () => {
    console.log('');
    console.log('  PMW Vagas rodando!');
    console.log(`  Local:   http://localhost:${PORT}`);
    console.log(`  Banco:   ${DB_KIND}${DB_KIND === 'sqlite' ? ' (arquivo local — use DATABASE_URL para Postgres na Vercel)' : ''}`);
    console.log('  O PRIMEIRO cadastro criado será o administrador do site.');
    console.log('');
  });
})().catch((e) => {
  console.error('Falha ao iniciar:', e.message);
  process.exit(1);
});
