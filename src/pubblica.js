// Pubblicazione. Regola d'oro: un post non deve mai uscire due volte.
// Per questo, prima dell'ultimo passo, si salva l'id del contenitore: se qualcosa si
// interrompe, si chiede a Instagram se quel contenitore è stato pubblicato oppure no.
import { aggiorna, leggiStato } from './archivio.js';
import { eOra } from './calendario.js';
import { ErroreUtente } from './errori.js';
import { rapportoPost } from './foto.js';
import * as ig from './instagram.js';
import { firmaImmagine } from './sicurezza.js';

const INTERROTTA_DOPO = 10 * 60_000; // più della durata massima di una richiesta (5 minuti)

export const percorsoImmagine = (foto, rapporto) => `/api/immagine/${foto.id}-${Math.round(rapporto * 1000)}.jpg`;

function indirizzoPubblico() {
  const dominio = process.env.URL_PUBBLICO || (process.env.VERCEL_PROJECT_PRODUCTION_URL && `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  if (!dominio) throw new ErroreUtente('Per pubblicare, l’app deve essere online.', 500);
  return dominio.replace(/\/$/, '');
}

const modifica = (id, fn) => aggiorna((s) => {
  const p = s.post.find((x) => x.id === id);
  if (p) fn(p, s);
});

const segnaPubblicato = (id, extra = {}) => modifica(id, (p) => {
  Object.assign(p, { stato: 'pubblicato', pubblicato: new Date().toISOString(), errore: null, contenitore: null, ...extra });
});

export async function pubblica(id) {
  let prima;
  const post = await aggiorna((s) => {
    const p = s.post.find((x) => x.id === id);
    if (!p) throw new ErroreUtente('Post non trovato.', 404);
    if (p.stato !== 'bozza' && p.stato !== 'coda') throw new ErroreUtente('Questo post è già in pubblicazione o pubblicato.', 409);
    prima = p.stato;
    Object.assign(p, { stato: 'pubblicazione', iniziata: Date.now(), contenitore: null, errore: null });
    return structuredClone(p);
  });

  let token;
  let contenitore;
  try {
    token = ig.tokenAttuale(await leggiStato());
    const { user_id: igId } = await ig.profilo(token);
    const rapporto = rapportoPost(post.foto);
    const immagini = post.foto.map((f) => ({ url: indirizzoPubblico() + firmaImmagine(percorsoImmagine(f, rapporto)), alt: f.alt }));
    const pronto = await ig.creaContenitore(token, igId, immagini, post.testo);
    await modifica(id, (p) => { p.contenitore = pronto; });
    contenitore = pronto;
    const mediaId = await ig.pubblicaContenitore(token, igId, contenitore);
    const link = await ig.linkPost(token, mediaId).catch(() => null);
    await segnaPubblicato(id, { link });
  } catch (e) {
    if (contenitore) {
      // L'errore è arrivato durante l'ultimo passo: potrebbe essere uscito lo stesso.
      const esito = await ig.statoContenitore(token, contenitore).catch(() => null);
      if (esito === 'PUBLISHED') return segnaPubblicato(id, { link: null });
      if (!esito) throw e; // resta "in pubblicazione": ci pensa `recupera` al prossimo giro
    }
    const temporaneo = e instanceof ig.ErroreInstagram && e.temporaneo;
    await modifica(id, (p, s) => {
      Object.assign(p, { stato: temporaneo ? prima : 'bozza', contenitore: null, errore: e.message });
      if (e.tokenScaduto) s.avviso = `Instagram: ${e.message}`;
    });
    throw e;
  }
}

// Sistema i post rimasti a metà.
async function recupera() {
  const stato = await leggiStato();
  for (const p of stato.post.filter((x) => x.stato === 'pubblicazione' && Date.now() - x.iniziata > INTERROTTA_DOPO)) {
    const esito = p.contenitore ? await ig.statoContenitore(ig.tokenAttuale(stato), p.contenitore) : 'MAI_CREATO';
    if (esito === 'PUBLISHED') await segnaPubblicato(p.id, { link: null });
    else await modifica(p.id, (x) => Object.assign(x, { stato: 'bozza', contenitore: null, errore: 'La pubblicazione si è interrotta e il post non è uscito. Approvalo di nuovo.' }));
  }
}

// Rinnova il token quando serve e controlla che funzioni; se no, accende l'avviso nell'app.
async function curaToken() {
  const stato = await leggiStato();
  let avviso = null;
  let nuovo = null;
  try {
    nuovo = await ig.rinnovaToken(stato);
    await ig.profilo(ig.tokenAttuale({ ...stato, token: nuovo || stato.token }));
  } catch (e) {
    avviso = `Instagram: ${e.message}`;
  }
  if (nuovo || avviso !== stato.avviso) {
    await aggiorna((s) => {
      if (nuovo) s.token = nuovo;
      s.avviso = avviso;
    });
  }
  return !avviso;
}

// Chiamata ogni ora da Vercel.
export async function orologio(istante = new Date()) {
  if (!process.env.IG_TOKEN) return { esito: 'instagram non collegato' };
  if (!(await curaToken())) return { esito: 'instagram non risponde' };
  await recupera();
  const stato = await leggiStato();
  const prossimo = stato.post.find((p) => p.stato === 'coda');
  if (!eOra(stato, istante) || !prossimo || stato.post.some((p) => p.stato === 'pubblicazione')) return { esito: 'niente da fare' };
  await pubblica(prossimo.id);
  return { esito: 'pubblicato', id: prossimo.id };
}
