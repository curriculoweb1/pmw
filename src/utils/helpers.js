// Helpers usados nas views e rotas.
const { formatPhone } = require('./phone');

function timeAgo(dateStr) {
  if (!dateStr) return '';
  const then = new Date(dateStr.replace(' ', 'T') + (dateStr.length === 19 ? 'Z' : ''));
  const diff = Date.now() - then.getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'agora mesmo';
  if (mins < 60) return `há ${mins} min`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `há ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `há ${days} dia${days > 1 ? 's' : ''}`;
  return new Date(then).toLocaleDateString('pt-BR');
}

function stars(rating) {
  const full = Math.round(rating || 0);
  return '★'.repeat(full) + '☆'.repeat(5 - full);
}

const STATUS_LABELS = {
  pending: 'Aguardando resposta',
  accepted: 'Aceita',
  rejected: 'Recusada',
};

/** Tempo restante até uma data (ex.: validade de 7 dias da vaga). */
function expiresIn(dateStr) {
  if (!dateStr) return '';
  const then = new Date(String(dateStr).replace(' ', 'T') + 'Z');
  if (Number.isNaN(then.getTime())) return '';
  const diff = then.getTime() - Date.now();
  if (diff <= 0) return 'expirada';
  const hours = Math.floor(diff / 3600000);
  if (hours < 1) return 'expira em menos de 1 h';
  if (hours < 24) return `expira em ${hours} h`;
  const days = Math.ceil(diff / 86400000);
  return `expira em ${days} dia${days > 1 ? 's' : ''}`;
}

const VACANCY_STATUS_LABELS = {
  pending: 'Em análise',
  approved: 'Publicada',
  rejected: 'Recusada',
  filled: 'Preenchida',
  expired: 'Expirada',
};

const MESSAGE_TYPE_LABELS = {
  general: 'Mensagem',
  invitation: 'Convite de vaga',
  accepted: 'Candidatura aceita',
  rejected: 'Candidatura recusada',
  approved: 'Vaga aprovada',
  rejected_vacancy: 'Vaga recusada',
  expired: 'Vaga expirada',
  hire: 'Contratação',
  review: 'Avaliação recebida',
};

/** Classe visual do chip conforme o tipo da mensagem. */
function messageChipClass(type) {
  if (type === 'accepted' || type === 'approved' || type === 'hire') return 'ok';
  if (type === 'invitation') return 'info';
  if (type === 'rejected' || type === 'rejected_vacancy' || type === 'expired') return 'busy';
  return 'muted';
}

/** Preço informativo de produto de loja (sem checkout/pagamento). */
function formatPrice(value) {
  const n = Number(value || 0);
  return n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

module.exports = {
  timeAgo,
  stars,
  STATUS_LABELS,
  VACANCY_STATUS_LABELS,
  MESSAGE_TYPE_LABELS,
  formatPhone,
  esc,
  formatPrice,
  expiresIn,
  messageChipClass,
};
