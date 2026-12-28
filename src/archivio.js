// Dove stanno i dati: un file stato.json (post e impostazioni) e le foto.
// Online usa Vercel Blob (privato), sul computer la cartella dati/.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import * as blob from '@vercel/blob';

const FILE_STATO = 'stato.json';

export const statoIniziale = () => ({
  impostazioni: { attivo: true, automatico: false, giorni: [1, 3, 5], ora: 18, profilo: '', hashtag: '' },
  post: [],
  token: null,
  avviso: null,
});

class Conflitto extends Error {}

const suBlob = {
  async leggi(nome) {
    let etag;
    try {
      // Prima l'etag, poi il contenuto: se cambia nel mezzo, la scrittura fallisce e si riprova.
      ({ etag } = await blob.head(nome));
    } catch (e) {
      if (e instanceof blob.BlobNotFoundError) return null;
      throw e;
    }
    const r = await blob.get(nome, { access: 'private', useCache: false });
    if (!r) return null;
    return { dati: Buffer.from(await new Response(r.stream).arrayBuffer()), etag };
  },
  async scrivi(nome, dati, tipo, etag) {
    try {
      await blob.put(nome, dati, {
        access: 'private',
        contentType: tipo,
        ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
      });
    } catch (e) {
      if (e instanceof blob.BlobPreconditionFailedError) throw new Conflitto();
      // Primo salvataggio in assoluto: qualcun altro ha creato il file un attimo prima.
      if (!etag && /already exists/i.test(e.message)) throw new Conflitto();
      throw e;
    }
  },
  elimina: (nomi) => blob.del(nomi),
};

const cartella = () => path.resolve(process.env.CARTELLA_DATI || 'dati');

let ultima = Promise.resolve();
const suDisco = {
  async leggi(nome) {
    try {
      const dati = await readFile(path.join(cartella(), nome));
      return { dati, etag: createHash('sha256').update(dati).digest('hex') };
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
  },
  // Una scrittura alla volta, così controllo e salvataggio non si accavallano.
  scrivi(...argomenti) {
    const turno = ultima.then(() => suDisco.scriviSubito(...argomenti));
    ultima = turno.catch(() => {});
    return turno;
  },
  async scriviSubito(nome, dati, _tipo, etag) {
    const file = path.join(cartella(), nome);
    if ((await suDisco.leggi(nome))?.etag !== etag) throw new Conflitto();
    await mkdir(path.dirname(file), { recursive: true });
    const temporaneo = `${file}.${randomUUID()}`;
    await writeFile(temporaneo, dati);
    await rename(temporaneo, file);
  },
  elimina: (nomi) => Promise.all(nomi.map((n) => rm(path.join(cartella(), n), { force: true }))),
};

const deposito = () => (process.env.BLOB_STORE_ID || process.env.BLOB_READ_WRITE_TOKEN ? suBlob : suDisco);

export const archivioPronto = () => deposito() === suBlob || !process.env.VERCEL;

export async function leggiStato() {
  const r = await deposito().leggi(FILE_STATO);
  return r ? JSON.parse(r.dati) : statoIniziale();
}

// Legge, applica la modifica e salva. Se nel frattempo un'altra richiesta ha salvato,
// ricomincia dai dati nuovi: `modifica` può quindi essere chiamata più volte.
export async function aggiorna(modifica) {
  for (let tentativo = 0; tentativo < 8; tentativo++) {
    const r = await deposito().leggi(FILE_STATO);
    const stato = r ? JSON.parse(r.dati) : statoIniziale();
    const risultato = modifica(stato);
    try {
      await deposito().scrivi(FILE_STATO, JSON.stringify(stato), 'application/json', r?.etag);
      return risultato;
    } catch (e) {
      if (!(e instanceof Conflitto)) throw e;
      await new Promise((ok) => setTimeout(ok, 50 + Math.random() * 150 * (tentativo + 1)));
    }
  }
  throw new Error('Troppi salvataggi contemporanei: riprova tra poco.');
}

const nomeFoto = (id) => `foto/${id}.jpg`;

export async function salvaFoto(jpeg) {
  const id = randomUUID();
  await deposito().scrivi(nomeFoto(id), jpeg, 'image/jpeg');
  return id;
}

export async function leggiFoto(id) {
  return (await deposito().leggi(nomeFoto(id)))?.dati ?? null;
}

export async function eliminaFoto(ids) {
  if (ids.length) await deposito().elimina(ids.map(nomeFoto));
}
