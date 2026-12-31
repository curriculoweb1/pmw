// Lojas parceiras — espaço de publicidade dentro do PMW Vagas.
// A vitrine começa vazia; quando as lojas forem cadastradas, cada item
// seguirá o formato abaixo e o card levará à página individual da loja:
// { id, slug, name, description, photo?, url? }
const stores = [];

function getStores() {
  return stores;
}

module.exports = { getStores };
