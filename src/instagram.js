// API ufficiale di Instagram (Instagram API with Instagram Login).
import { cifra, decifra, impronta } from './sicurezza.js';

const base = () => process.env.IG_API_BASE || 'https://graph.instagram.com';
const VERSIONE = 'v27.0';
const GIORNO = 86_400_000;

export class ErroreInstagram extends Error {
  constructor(messaggio, { codice, temporaneo = false } = {}) {
    super(messaggio);
    this.codice = codice;
    this.tokenScaduto = codice === 190;
    // Temporaneo: il post va bene, il problema è altrove (rete, limiti, token). Si può riprovare.
    this.temporaneo = temporaneo || [1, 2, 4, 9, 17, 32, 190, 613].includes(codice);
  }
}

async function chiama(token, metodo, percorso, dati = {}) {
  const url = new URL(`${base()}/${VERSIONE}/${percorso}`);
  const opzioni = { method: metodo, headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(60_000) };
  if (metodo === 'GET') for (const [k, v] of Object.entries(dati)) url.searchParams.set(k, v);
  else opzioni.body = new URLSearchParams(dati);
  return leggi(await fetch(url, opzioni).catch(reteAssente));
}

const reteAssente = () => {
  throw new ErroreInstagram('Instagram non risponde.', { temporaneo: true });
};

async function leggi(risposta) {
  const r = await risposta.json().catch(() => ({}));
  if (!risposta.ok || r.error) {
    const e = r.error || {};
    throw new ErroreInstagram(
      e.code === 190 ? 'La chiave di Instagram è scaduta: va generata di nuovo.' : e.error_user_msg || e.message || `Errore ${risposta.status}`,
      { codice: e.code, temporaneo: risposta.status >= 500 },
    );
  }
  return r;
}

// Il token parte dalla variabile IG_TOKEN; le versioni rinnovate stanno, cifrate, nell'archivio.
// Se si cambia IG_TOKEN, vince quello nuovo.
export function tokenAttuale(stato) {
  const iniziale = process.env.IG_TOKEN;
  if (!iniziale) throw new ErroreInstagram('Instagram non è ancora collegato.', { temporaneo: true });
  if (stato.token?.origine === impronta(iniziale)) {
    try {
      return decifra(stato.token.cifrato);
    } catch { /* CRON_SECRET cambiato: si riparte da IG_TOKEN */ }
  }
  return iniziale;
}

// Il token dura 60 giorni: lo si rinnova ogni settimana. Restituisce il nuovo record, o null se non serve.
export async function rinnovaToken(stato, ora = Date.now()) {
  const origine = impronta(process.env.IG_TOKEN);
  const token = tokenAttuale(stato);
  if (stato.token?.origine !== origine) return { origine, cifrato: cifra(token), rinnovato: ora };
  if (ora - stato.token.rinnovato < 7 * GIORNO) return null;
  const url = new URL(`${base()}/refresh_access_token`);
  url.searchParams.set('grant_type', 'ig_refresh_token');
  url.searchParams.set('access_token', token);
  const r = await leggi(await fetch(url, { signal: AbortSignal.timeout(30_000) }).catch(reteAssente));
  return { origine, cifrato: cifra(r.access_token), rinnovato: ora };
}

export const profilo = (token) => chiama(token, 'GET', 'me', { fields: 'user_id,username' });

// Iscritti e reazioni agli ultimi post: servono per capire che cosa funziona.
export async function numeri(token) {
  const { user_id: igId, followers_count: iscritti } = await chiama(token, 'GET', 'me', { fields: 'user_id,followers_count' });
  const { data = [] } = await chiama(token, 'GET', `${igId}/media`, { fields: 'caption,timestamp,like_count,comments_count', limit: 25 });
  return {
    iscritti: iscritti ?? null,
    post: data.map((p) => ({ data: p.timestamp?.slice(0, 10), testo: (p.caption || '').slice(0, 300), mi_piace: p.like_count ?? null, commenti: p.comments_count ?? null })),
  };
}

export const statoContenitore = async (token, id) =>
  (await chiama(token, 'GET', id, { fields: 'status_code' })).status_code;

async function attendi(token, id) {
  for (let i = 0; i < 30; i++) {
    const stato = await statoContenitore(token, id);
    if (stato === 'FINISHED') return;
    if (stato !== 'IN_PROGRESS') throw new ErroreInstagram('Instagram non è riuscito a elaborare le foto.');
    await new Promise((ok) => setTimeout(ok, Number(process.env.IG_ATTESA_MS || 2000)));
  }
  throw new ErroreInstagram('Instagram ci sta mettendo troppo a elaborare le foto.', { temporaneo: true });
}

// Prepara il post su Instagram senza pubblicarlo.
export async function creaContenitore(token, igId, immagini, testo) {
  const crea = async (dati) => (await chiama(token, 'POST', `${igId}/media`, dati)).id;
  const descrizione = (alt) => (alt ? { alt_text: alt.slice(0, 1000) } : {});
  let id;
  if (immagini.length === 1) {
    id = await crea({ image_url: immagini[0].url, caption: testo, ...descrizione(immagini[0].alt) });
  } else {
    const figli = [];
    for (const i of immagini) figli.push(await crea({ image_url: i.url, is_carousel_item: 'true', ...descrizione(i.alt) }));
    for (const f of figli) await attendi(token, f);
    id = await crea({ media_type: 'CAROUSEL', children: figli.join(','), caption: testo });
  }
  await attendi(token, id);
  return id;
}

export const pubblicaContenitore = async (token, igId, id) =>
  (await chiama(token, 'POST', `${igId}/media_publish`, { creation_id: id })).id;

export const linkPost = async (token, id) => (await chiama(token, 'GET', id, { fields: 'permalink' })).permalink;
