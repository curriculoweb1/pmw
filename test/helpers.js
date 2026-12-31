// Utilitários para os testes: sobe a app num banco temporário e faz fetch com cookies.
const { createApp } = require('../src/app');

function startServer() {
  const app = createApp();
  return new Promise((resolve) => {
    const server = app.listen(0, () => resolve({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}

class Client {
  constructor(base) {
    this.base = base;
    this.cookie = null;
  }

  async request(path, { method = 'GET', form, redirect = 'manual' } = {}) {
    const headers = {};
    if (this.cookie) headers.cookie = this.cookie;
    let body;
    if (form) {
      body = form;
      // fetch define o content-type do multipart automaticamente
    }
    const res = await fetch(this.base + path, { method, headers, body, redirect });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) this.cookie = setCookie.split(';')[0];
    return res;
  }

  /** Pega o token CSRF de uma página GET. */
  async csrf(path = '/cadastrar') {
    const res = await this.request(path);
    const html = await res.text();
    const m = html.match(/name="_csrf" value="([0-9a-f]+)"/);
    return m ? m[1] : '';
  }

  async register({ name, phone, password, is_provider, is_seeker, is_store, profession_id, profession_ids, photo,
    address, neighborhood, city, store_name, store_description, store_sells, store_address, store_neighborhood, store_city,
    store_photo }) {
    const token = await this.csrf('/cadastrar');
    const form = new FormData(); // multipart: só o cadastro envia foto
    form.set('_csrf', token);
    form.set('name', name);
    form.set('phone', phone);
    form.set('password', password);
    if (is_provider) form.set('is_provider', 'on');
    if (is_seeker) form.set('is_seeker', 'on');
    if (is_store) form.set('is_store', 'on');
    for (const [k, v] of Object.entries({ address, neighborhood, city,
      store_name, store_description, store_sells, store_address, store_neighborhood, store_city })) {
      if (v !== undefined) form.set(k, String(v));
    }
    if (Array.isArray(profession_ids) && profession_ids.length) {
      for (const pid of profession_ids) form.append('profession_ids', String(pid));
    } else if (profession_id) {
      form.set('profession_id', String(profession_id));
    }
    form.set('photo', new Blob([Buffer.from(PNG_1PX)], { type: 'image/png' }), 'foto.png');
    if (is_store && store_photo !== null) {
      form.set('store_photo', new Blob([Buffer.from(store_photo || PNG_1PX)], { type: 'image/png' }), 'loja.png');
    }
    return this.request('/cadastrar', { method: 'POST', form });
  }

  async login(phone, password) {
    const token = await this.csrf('/entrar');
    const form = new URLSearchParams();
    form.set('_csrf', token);
    form.set('phone', phone);
    form.set('password', password);
    return this.request('/entrar', { method: 'POST', form });
  }

  async post(path, fields) {
    const token = await this.csrf(path);
    const form = new URLSearchParams(); // urlencoded: formulários comuns
    form.set('_csrf', token);
    for (const [k, v] of Object.entries(fields)) {
      if (Array.isArray(v)) {
        for (const item of v) form.append(k, String(item));
      } else {
        form.set(k, String(v));
      }
    }
    return this.request(path, { method: 'POST', form });
  }

  /** POST multipart com foto opcional no campo 'photo' (lojas e produtos). */
  async postPhoto(path, fields, photoBuffer = PNG_1PX) {
    const token = await this.csrf(path);
    const form = new FormData();
    form.set('_csrf', token);
    const hasRemovePhoto = fields && fields.remove_photo;
    for (const [k, v] of Object.entries(fields || {})) {
      if (k === 'remove_photo') {
        // Envia o flag de remoção, mas NÃO envia foto (o backend vai limpar a foto)
        form.set(k, String(v));
      } else if (v !== undefined && v !== null) {
        form.set(k, String(v));
      }
    }
    // Apenas envia foto se não houver flag de remoção
    if (!hasRemovePhoto) {
      form.set('photo', new Blob([Buffer.from(photoBuffer)], { type: 'image/png' }), 'foto.png');
    }
    return this.request(path, { method: 'POST', form });
  }
}

// PNG 1x1 válido (base64)
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64'
);

module.exports = { startServer, Client, PNG_1PX };
