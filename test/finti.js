// Finto Instagram e finto Claude, per provare tutto senza toccare gli account veri.
import http from 'node:http';

const avvia = (gestore) => new Promise((ok) => {
  const s = http.createServer(async (req, res) => {
    const pezzi = [];
    for await (const p of req) pezzi.push(p);
    const [codice, dati] = await gestore(req, new URL(req.url, 'http://x'), Buffer.concat(pezzi).toString());
    if (codice === 0) return req.socket.destroy();
    res.writeHead(codice, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(dati));
  });
  s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}`, chiudi: () => s.close() }));
});

export async function fintoInstagram() {
  const ig = { contenitori: {}, usciti: [], guasto: null, rinnovi: 0, tokenVisti: new Set() };
  let n = 0;
  const errore = (code, message) => [400, { error: { code, message } }];
  const s = await avvia(async (req, url, corpo) => {
    const p = Object.fromEntries(new URLSearchParams(corpo));
    const [, versione, a, b] = url.pathname.split('/');
    if (versione === 'refresh_access_token') {
      ig.rinnovi++;
      return [200, { access_token: `rinnovato-${ig.rinnovi}`, expires_in: 5184000 }];
    }
    ig.tokenVisti.add(req.headers.authorization);
    if (ig.guasto === 'token') return errore(190, 'Error validating access token');
    if (a === 'me') return [200, { user_id: '99', username: 'ceramiche_prova', followers_count: 120 }];
    if (b === 'media' && req.method === 'GET') return [200, { data: [{ caption: 'Vaso blu', timestamp: '2026-06-01T10:00:00+0000', like_count: 31, comments_count: 4 }] }];
    if (b === 'media') {
      if (ig.guasto === 'foto') return errore(36003, 'The aspect ratio is not supported.');
      // Come il vero Instagram, scarica subito l'immagine dal link pubblico.
      if (p.image_url) {
        const r = await fetch(p.image_url);
        if (!r.ok || r.headers.get('content-type') !== 'image/jpeg') return errore(9004, 'Immagine non raggiungibile');
        p.byte = Buffer.from(await r.arrayBuffer());
      }
      ig.contenitori[`c${++n}`] = { ...p, stato: 'FINISHED' };
      return [200, { id: `c${n}` }];
    }
    if (b === 'media_publish') {
      if (ig.guasto === 'prima') return [0];
      const c = ig.contenitori[p.creation_id];
      c.stato = 'PUBLISHED';
      ig.usciti.push(c);
      if (ig.guasto === 'dopo') return [0]; // pubblicato, ma la risposta si perde
      return [200, { id: `m${++n}` }];
    }
    if (a?.startsWith('c')) return ig.guasto === 'muto' ? [0] : [200, { status_code: ig.contenitori[a].stato }];
    return [200, { permalink: `https://www.instagram.com/p/${a}/` }];
  });
  return Object.assign(ig, s);
}

export async function fintoClaude() {
  const c = { richieste: [], risposta: null };
  const s = await avvia((_req, _url, corpo) => {
    const richiesta = JSON.parse(corpo);
    c.richieste.push(richiesta);
    if (c.risposta === 'errore') return [400, { type: 'error', error: { type: 'invalid_request_error', message: 'no' } }];
    return [200, {
      id: 'msg_1', type: 'message', role: 'assistant', model: richiesta.model, stop_reason: 'end_turn', stop_sequence: null,
      content: [{ type: 'text', text: JSON.stringify(c.risposta) }], usage: { input_tokens: 1, output_tokens: 1 },
    }];
  });
  return Object.assign(c, s);
}
