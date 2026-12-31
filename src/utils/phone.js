// Validação e normalização de telefone (padrão brasileiro com DDD, aceita +55).
// Detecta números de telefone dentro de textos (para bloquear em descrições de vagas).

function onlyDigits(value) {
  return String(value || '').replace(/\D+/g, '');
}

/**
 * Normaliza o telefone para armazenamento.
 * Retorna { ok, normalized, error }.
 * Aceita: (11) 91234-5678 | 11 91234-5678 | +55 11 91234-5678 | 11912345678
 */
function normalizePhone(raw) {
  const digits = onlyDigits(raw);
  let d = digits;

  // Remove prefixo do país (55) se veio com DDD completo.
  if (d.length === 13 && d.startsWith('55')) d = d.slice(2);
  if (d.length === 12 && d.startsWith('55')) d = d.slice(2);

  if (d.length !== 10 && d.length !== 11) {
    return { ok: false, normalized: null, error: 'Telefone inválido. Use o formato (11) 91234-5678 (com DDD).' };
  }

  const ddd = d.slice(0, 2);
  if (!/^[1-9]\d$/.test(ddd)) {
    return { ok: false, normalized: null, error: 'DDD inválido.' };
  }

  return { ok: true, normalized: d, error: null };
}

/** Formata para exibição: 11912345678 -> (11) 91234-5678 */
function formatPhone(stored) {
  const d = onlyDigits(stored);
  if (d.length === 11) return `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
  if (d.length === 10) return `(${d.slice(0, 2)}) ${d.slice(2, 6)}-${d.slice(6)}`;
  return stored;
}

/**
 * Detecta se um texto contém número de telefone (8+ dígitos, mesmo com
 * separadores). Usado para impedir telefone na descrição de vagas.
 */
const PHONE_IN_TEXT_RE = /(?<![\w\d])[\+]?[\d\s\-().]{8,}(?![\w\d])/;

function containsPhone(text) {
  if (!text) return false;
  const withoutSpaces = String(text).replace(/\s+/g, '');
  // Heurística 1: sequência de 8+ dígitos (puros ou com separadores).
  if (/\d{8,}/.test(onlyDigits(text))) return true;
  // Heurística 2: blocos tipo 91234-5678 / (11)9... / +55...
  if (PHONE_IN_TEXT_RE.test(withoutSpaces) && /\d{8,}/.test(withoutSpaces)) return true;
  return false;
}

module.exports = { onlyDigits, normalizePhone, formatPhone, containsPhone };
