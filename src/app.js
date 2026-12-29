// Tutte le richieste dell'app passano da qui.
import { randomUUID } from 'node:crypto';
import { aggiorna, archivioPronto, eliminaFoto, leggiFoto, leggiStato, salvaFoto } from './archivio.js';
import { prossimeDate } from './calendario.js';
import { ErroreUtente } from './errori.js';
import { componi, normalizza, perClaude, rapportoPost } from './foto.js';
import { ErroreInstagram, numeri, profilo, tokenAttuale } from './instagram.js';
import { orologio, percorsoImmagine, pubblica } from './pubblica.js';
import { creaCookie, immagineFirmata, passwordConfigurata, sessioneValida, uguali } from './sicurezza.js';
import { azioniCrescita, MASSIMO_FOTO, preparaPost, riscrivi } from './testi.js';

const UUID = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}';
const json = (dati, stato = 200, intestazioni = {}) =>
  Response.json(dati, { status: stato, headers: { 'Cache-Control': 'no-store', ...intestazioni } });

const testo = (v, max) => {
  if (typeof v !== 'string') throw new ErroreUtente('Dati non validi.');
  return v.trim().slice(0, max);
};
const trova = (stato, id) => stato.post.find((p) => p.id === id) ?? (() => { throw new ErroreUtente('Post non trovato.', 404); })();
const modificabile = (p) => {
  if (p.stato !== 'bozza' && p.stato !== 'coda') throw new ErroreUtente('Questo post non si può più modificare.', 409);
  return p;
};
const inFondo = (stato, p) => { stato.post = [...stato.post.filter((x) => x !== p), p]; };

// Lo stato come lo vede la pagina: senza token, con i link delle immagini e le date previste.
async function vista() {
  const stato = await leggiStato();
  const coda = stato.post.filter((p) => p.stato === 'coda');
  const date = prossimeDate(stato, coda.length);
  return {
    impostazioni: stato.impostazioni,
    avviso: stato.avviso,
    crescita: stato.crescita ?? null,
    mancano: [
      !archivioPronto() && 'l’archivio (Vercel Blob)',
      !(process.env.ANTHROPIC_API_KEY && process.env.CLAUDE_MODEL) && 'Claude (ANTHROPIC_API_KEY e CLAUDE_MODEL)',
      !process.env.IG_TOKEN && 'Instagram (IG_TOKEN)',
    ].filter(Boolean),
    post: stato.post.map(({ id, stato: s, testo: t, domanda, errore, link, pubblicato, foto }) => ({
      id, stato: s, testo: t, domanda, errore, link, pubblicato,
      foto: foto.map((f) => ({ id: f.id, alt: f.alt, url: percorsoImmagine(f, rapportoPost(foto)) })),
      previsto: s === 'coda' ? date[coda.findIndex((p) => p.id === id)] ?? null : null,
    })),
  };
}

const rotte = [
  ['GET', /^\/api\/stato$/, () => vista()],

  ['GET', /^\/api\/instagram$/, async () => ({ nome: (await profilo(tokenAttuale(await leggiStato()))).username })],

  ['POST', /^\/api\/foto$/, async (richiesta) => {
    const f = await normalizza(Buffer.from(await richiesta.arrayBuffer()));
    return { id: await salvaFoto(f.jpeg), larghezza: f.larghezza, altezza: f.altezza };
  }],

  ['POST', /^\/api\/prepara$/, async (richiesta) => {
    const { foto, nota = '' } = await richiesta.json();
    const valide = Array.isArray(foto) && foto.length >= 1 && foto.length <= MASSIMO_FOTO
      && new Set(foto.map((f) => f?.id)).size === foto.length
      && foto.every((f) => new RegExp(`^${UUID}$`).test(f?.id) && f.larghezza > 0 && f.altezza > 0);
    if (!valide) throw new ErroreUtente(`Carica da 1 a ${MASSIMO_FOTO} foto.`);
    const note = testo(nota, 2000);
    const stato = await leggiStato();
    const jpeg = await Promise.all(foto.map((f) => leggiFoto(f.id)));
    if (jpeg.includes(null)) throw new ErroreUtente('Una foto non si è caricata: riprova.');
    const pronti = await preparaPost(stato, await Promise.all(jpeg.map(perClaude)), note);
    const nuovi = pronti.map((p) => ({
      id: randomUUID(),
      creato: new Date().toISOString(),
      nota: note,
      testo: p.testo,
      domanda: p.domanda,
      foto: p.foto.map(({ numero, descrizione }) => {
        const { id, larghezza, altezza } = foto[numero - 1];
        return { id, larghezza, altezza, alt: descrizione };
      }),
    }));
    await aggiorna((s) => {
      // In automatico va in coda tutto, tranne ciò su cui Claude ha un dubbio.
      s.post.push(...nuovi.map((p) => ({ ...p, stato: s.impostazioni.automatico && !p.domanda ? 'coda' : 'bozza' })));
    });
    return vista();
  }],

  ['PATCH', new RegExp(`^/api/post/(${UUID})$`), async (richiesta, [id]) => {
    const d = await richiesta.json();
    let tolte = [];
    await aggiorna((s) => {
      const p = modificabile(trova(s, id));
      if (d.testo !== undefined) p.testo = testo(d.testo, 2200);
      if (d.foto !== undefined) {
        const nuove = Array.isArray(d.foto) ? [...new Set(d.foto)].map((f) => p.foto.find((x) => x.id === f)) : [];
        if (!nuove.length || nuove.includes(undefined)) throw new ErroreUtente('Dati non validi.');
        tolte = p.foto.filter((f) => !nuove.includes(f)).map((f) => f.id);
        p.foto = nuove;
      }
      if (d.stato === 'coda' && p.stato !== 'coda') {
        if (!p.testo) throw new ErroreUtente('Manca il testo.');
        Object.assign(p, { stato: 'coda', errore: null, domanda: null });
        inFondo(s, p);
      }
      if (d.stato === 'bozza') p.stato = 'bozza';
      if (d.primo === true) s.post = [p, ...s.post.filter((x) => x !== p)];
    });
    await eliminaFoto(tolte);
    return vista();
  }],

  ['DELETE', new RegExp(`^/api/post/(${UUID})$`), async (_r, [id]) => {
    const foto = await aggiorna((s) => {
      const p = modificabile(trova(s, id));
      s.post = s.post.filter((x) => x !== p);
      return p.foto.map((f) => f.id);
    });
    await eliminaFoto(foto);
    return vista();
  }],

  ['POST', new RegExp(`^/api/post/(${UUID})/riscrivi$`), async (richiesta, [id]) => {
    const richiestaTesto = testo((await richiesta.json()).richiesta ?? '', 1000);
    const stato = await leggiStato();
    const post = modificabile(trova(stato, id));
    const jpeg = await Promise.all(post.foto.map((f) => leggiFoto(f.id)));
    const nuovo = await riscrivi(stato, post, await Promise.all(jpeg.map(perClaude)), richiestaTesto);
    await aggiorna((s) => { Object.assign(modificabile(trova(s, id)), { testo: nuovo, domanda: null }); });
    return vista();
  }],

  ['POST', new RegExp(`^/api/post/(${UUID})/pubblica$`), async (_r, [id]) => {
    if (!trova(await leggiStato(), id).testo) throw new ErroreUtente('Manca il testo.');
    await pubblica(id);
    return vista();
  }],

  ['POST', /^\/api\/crescita$/, async () => {
    const stato = await leggiStato();
    // Senza numeri (Instagram non collegato o fermo) il piano si fa lo stesso.
    const dati = process.env.IG_TOKEN ? await numeri(tokenAttuale(stato)).catch(() => null) : null;
    const piano = await azioniCrescita(stato, dati);
    await aggiorna((s) => {
      s.crescita = { creato: new Date().toISOString(), iscritti: dati?.iscritti ?? null, osservazione: piano.osservazione, azioni: piano.azioni.map((a) => ({ ...a, fatta: false })) };
    });
    return vista();
  }],

  ['PATCH', /^\/api\/crescita$/, async (richiesta) => {
    const { indice, fatta } = await richiesta.json();
    await aggiorna((s) => {
      const azione = Number.isInteger(indice) && s.crescita?.azioni[indice];
      if (!azione) throw new ErroreUtente('Azione non trovata.', 404);
      azione.fatta = fatta === true;
    });
    return vista();
  }],

  ['PUT', /^\/api\/impostazioni$/, async (richiesta) => {
    const d = await richiesta.json();
    const giorni = Array.isArray(d.giorni) ? [...new Set(d.giorni)].filter((g) => Number.isInteger(g) && g >= 0 && g <= 6).sort() : [];
    if (!giorni.length) throw new ErroreUtente('Scegli almeno un giorno.');
    if (!Number.isInteger(d.ora) || d.ora < 7 || d.ora > 21) throw new ErroreUtente('Scegli un’ora tra le 7 e le 21.');
    const nuove = {
      attivo: d.attivo === true, automatico: d.automatico === true, giorni, ora: d.ora,
      profilo: testo(d.profilo ?? '', 3000), hashtag: testo(d.hashtag ?? '', 200),
    };
    await aggiorna((s) => { s.impostazioni = nuove; });
    return vista();
  }],
];

async function entra(richiesta, url) {
  if (!passwordConfigurata()) throw new ErroreUtente('Imposta APP_PASSWORD con almeno 12 caratteri.', 500);
  const { password } = await richiesta.json();
  if (!uguali(password, process.env.APP_PASSWORD)) {
    await new Promise((ok) => setTimeout(ok, 1000));
    throw new ErroreUtente('Password sbagliata.', 401);
  }
  const https = url.protocol === 'https:' || richiesta.headers.get('x-forwarded-proto') === 'https';
  return json({ ok: true }, 200, { 'Set-Cookie': creaCookie(https) });
}

async function immagine([id, millesimi]) {
  const jpeg = await leggiFoto(id);
  if (!jpeg) return json({ errore: 'Foto non trovata.' }, 404);
  return new Response(await componi(jpeg, Number(millesimi) / 1000), {
    headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' },
  });
}

export async function gestisci(richiesta) {
  try {
    const url = new URL(richiesta.url);
    const { method } = richiesta;
    if (method === 'POST' && url.pathname === '/api/entra') return await entra(richiesta, url);

    if (method === 'GET' && url.pathname === '/api/orologio') {
      const segreto = process.env.CRON_SECRET;
      if (!segreto || !uguali(richiesta.headers.get('authorization'), `Bearer ${segreto}`)) return json({ errore: 'Non autorizzato.' }, 401);
      return json(await orologio());
    }

    const dentro = sessioneValida(richiesta.headers.get('cookie'));
    const img = new RegExp(`^/api/immagine/(${UUID})-(\\d{3,4})\\.jpg$`).exec(url.pathname);
    if (img && (method === 'GET' || method === 'HEAD') && (dentro || immagineFirmata(url))) return await immagine(img.slice(1));

    if (!dentro) return json({ errore: 'Devi entrare con la password.' }, 401);
    for (const [metodo, percorso, fai] of rotte) {
      const m = metodo === method && percorso.exec(url.pathname);
      if (m) return json(await fai(richiesta, m.slice(1)));
    }
    return json({ errore: 'Pagina non trovata.' }, 404);
  } catch (e) {
    if (e instanceof ErroreUtente) return json({ errore: e.message }, e.stato);
    if (e instanceof ErroreInstagram) return json({ errore: e.message }, 502);
    if (e instanceof SyntaxError) return json({ errore: 'Dati non validi.' }, 400);
    console.error(e);
    return json({ errore: 'Qualcosa è andato storto. Riprova.' }, 500);
  }
}
