import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import sharp from 'sharp';
import { aggiorna, leggiStato } from '../src/archivio.js';
import { adesso, eOra, prossimeDate } from '../src/calendario.js';
import { componi } from '../src/foto.js';
import { orologio } from '../src/pubblica.js';
import { componiTesto, sistemaPiano } from '../src/testi.js';
import { server } from '../locale.js';
import { fintoClaude, fintoInstagram } from './finti.js';

const PASSWORD = 'una-password-lunga';
let ig, claude, sito, cookie;

before(async () => {
  [ig, claude] = await Promise.all([fintoInstagram(), fintoClaude()]);
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  sito = `http://127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    CARTELLA_DATI: await mkdtemp(path.join(os.tmpdir(), 'tornio-')), APP_PASSWORD: PASSWORD, CRON_SECRET: 'segreto-di-prova-123',
    IG_TOKEN: 'iniziale', IG_API_BASE: ig.url, IG_ATTESA_MS: '1', URL_PUBBLICO: sito,
    ANTHROPIC_API_KEY: 'finta', ANTHROPIC_BASE_URL: claude.url, CLAUDE_MODEL: 'modello-di-prova',
  });
  for (const v of ['BLOB_STORE_ID', 'BLOB_READ_WRITE_TOKEN']) delete process.env[v];
});
after(async () => {
  server.close(); ig.chiudi(); claude.chiudi();
  await rm(process.env.CARTELLA_DATI, { recursive: true, force: true });
});
beforeEach(async () => {
  Object.assign(ig, { contenitori: {}, usciti: [], guasto: null, rinnovi: 0, tokenVisti: new Set() });
  Object.assign(claude, { richieste: [], risposta: null });
  await rm(process.env.CARTELLA_DATI, { recursive: true, force: true });
  const r = await fetch(`${sito}/api/entra`, { method: 'POST', body: JSON.stringify({ password: PASSWORD }) });
  cookie = r.headers.get('set-cookie').split(';')[0];
});

const chiama = async (metodo, percorso, corpo) => {
  const r = await fetch(`${sito}/api/${percorso}`, { method: metodo, headers: { cookie }, body: corpo && (Buffer.isBuffer(corpo) ? corpo : JSON.stringify(corpo)) });
  return { codice: r.status, dati: await r.json() };
};
const immagine = (width, height) => sharp({ create: { width, height, channels: 3, background: '#b0562f' } }).jpeg().toBuffer();
const carica = async (...misure) => {
  const foto = [];
  for (const [l, a] of misure) foto.push((await chiama('POST', 'foto', await immagine(l, a))).dati);
  return foto;
};
const piano = (...gruppi) => ({ post: gruppi.map(([numeri, domanda = null]) => ({ foto: numeri.map((numero) => ({ numero, descrizione: `Foto ${numero}` })), testo: `Testo ${numeri}`, hashtag: ['#ceramica'], domanda })) });
const conBozza = async (...misure) => {
  claude.risposta = piano([misure.map((_, i) => i + 1)]);
  return (await chiama('POST', 'prepara', { foto: await carica(...misure) })).dati.post[0];
};
const LUNEDI_18 = new Date('2026-06-15T16:05:00Z'); // 18:05 in Italia

test('senza password non si entra e non si vedono le foto', async () => {
  const p = await conBozza([1200, 1600]);
  assert.equal((await fetch(`${sito}/api/stato`)).status, 401);
  assert.equal((await fetch(sito + p.foto[0].url)).status, 401);
  assert.equal((await fetch(`${sito + p.foto[0].url}?scade=9999999999&firma=falsa`)).status, 401);
  assert.equal((await fetch(`${sito}/api/stato`, { headers: { cookie: 'sessione=9999999999.falsa' } })).status, 401);
  assert.equal((await fetch(`${sito}/api/orologio`, { headers: { cookie } })).status, 401);
  assert.equal((await fetch(`${sito}/api/entra`, { method: 'POST', body: JSON.stringify({ password: 'sbagliata' }) })).status, 401);
});

test('dalle foto al post pubblicato', async () => {
  claude.risposta = piano([[2, 1]], [[3], 'Quanto è alto?']);
  const foto = await carica([1200, 1600], [1600, 1200], [1200, 1200]);
  let { dati } = await chiama('POST', 'prepara', { foto, nota: 'Gres, smalto cenere' });
  assert.deepEqual(dati.post.map((p) => [p.stato, p.foto.length, p.domanda]), [['bozza', 2, null], ['bozza', 1, 'Quanto è alto?']]);
  assert.equal(dati.post[0].testo, 'Testo 2,1\n\n#ceramica');

  const richiesta = claude.richieste[0];
  assert.equal(richiesta.model, 'modello-di-prova');
  assert.equal(richiesta.output_config.format.type, 'json_schema');
  assert.equal(richiesta.messages[0].content.filter((c) => c.type === 'image').length, 3);
  assert.match(richiesta.messages[0].content.at(-1).text, /Gres, smalto cenere/);

  const { id } = dati.post[0];
  ({ dati } = await chiama('PATCH', `post/${id}`, { testo: 'Corretto a mano', stato: 'coda' }));
  assert.match(dati.post.find((p) => p.id === id).previsto, /^\d{4}-\d\d-\d\d$/);

  assert.equal((await orologio(new Date('2026-06-15T12:00:00Z'))).esito, 'niente da fare');
  assert.equal((await orologio(LUNEDI_18)).esito, 'pubblicato');
  assert.equal(ig.usciti.length, 1);
  assert.equal(ig.usciti[0].caption, 'Corretto a mano');
  assert.equal(ig.usciti[0].media_type, 'CAROUSEL');
  const figli = ig.usciti[0].children.split(',').map((c) => ig.contenitori[c]);
  assert.deepEqual(figli.map((f) => f.alt_text), ['Foto 2', 'Foto 1']);
  for (const f of figli) { // tutte con le proporzioni della prima (4:3)
    const m = await sharp(f.byte).metadata();
    assert.equal(`${m.width}x${m.height}`, '1080x811');
  }
  ({ dati } = await chiama('GET', 'stato'));
  const uscito = dati.post.find((p) => p.id === id);
  assert.equal(uscito.stato, 'pubblicato');
  assert.match(uscito.link, /instagram\.com/);
  assert.equal((await chiama('PATCH', `post/${id}`, { testo: 'x' })).codice, 409);
  assert.equal((await chiama('POST', `post/${id}/pubblica`)).codice, 409);
});

test('in automatico va in coda da solo, tranne se Claude ha un dubbio', async () => {
  await chiama('PUT', 'impostazioni', { attivo: true, automatico: true, giorni: [2], ora: 9, profilo: 'Anna, Faenza', hashtag: '#bottega' });
  claude.risposta = piano([[1]], [[2], 'È sfocata?']);
  const { dati } = await chiama('POST', 'prepara', { foto: await carica([900, 900], [900, 900]) });
  assert.deepEqual(dati.post.map((p) => p.stato), ['coda', 'bozza']);
  assert.match(dati.post[0].testo, /#bottega #ceramica$/);
  assert.match(claude.richieste[0].messages[0].content.at(-1).text, /Anna, Faenza/);
});

test('se la risposta di Instagram si perde dopo la pubblicazione, il post non esce due volte', async () => {
  const { id } = await conBozza([1200, 1200]);
  ig.guasto = 'dopo';
  assert.equal((await chiama('POST', `post/${id}/pubblica`)).codice, 200);
  assert.equal(ig.usciti.length, 1);
  assert.equal((await leggiStato()).post[0].stato, 'pubblicato');
});

test('se la connessione cade prima della pubblicazione, il post torna dov’era', async () => {
  const { id } = await conBozza([1200, 1200]);
  await chiama('PATCH', `post/${id}`, { stato: 'coda' });
  ig.guasto = 'prima';
  assert.equal((await chiama('POST', `post/${id}/pubblica`)).codice, 502);
  const [p] = (await leggiStato()).post;
  assert.equal(p.stato, 'coda');
  assert.equal(p.errore, 'Instagram non risponde.');
  ig.guasto = null;
  await chiama('POST', `post/${id}/pubblica`);
  assert.equal(ig.usciti.length, 1);
});

test('un’app interrotta a metà si sistema da sola', async () => {
  const { id } = await conBozza([1200, 1200]);
  for (const [stato, atteso] of [['PUBLISHED', 'pubblicato'], ['FINISHED', 'bozza']]) {
    ig.contenitori.c0 = { stato };
    await aggiorna((s) => Object.assign(s.post[0], { stato: 'pubblicazione', contenitore: 'c0', iniziata: Date.now() - 3_600_000 }));
    await orologio(new Date('2026-06-16T10:00:00Z'));
    assert.equal((await leggiStato()).post.find((p) => p.id === id).stato, atteso);
  }
  assert.equal(ig.usciti.length, 0);
});

test('errori: foto rifiutata torna in bozza, chiave scaduta lascia la coda e avvisa', async () => {
  const { id } = await conBozza([1200, 1200]);
  await chiama('PATCH', `post/${id}`, { stato: 'coda' });
  ig.guasto = 'token';
  assert.equal((await orologio(LUNEDI_18)).esito, 'instagram non risponde');
  let s = await leggiStato();
  assert.equal(s.post[0].stato, 'coda');
  assert.match(s.avviso, /scaduta/);
  ig.guasto = 'foto';
  await assert.rejects(orologio(LUNEDI_18));
  s = await leggiStato();
  assert.equal(s.post[0].stato, 'bozza');
  assert.equal(s.avviso, null);
});

test('il token si rinnova ogni settimana e resta cifrato', async () => {
  await orologio();
  assert.equal(ig.rinnovi, 0);
  await aggiorna((s) => { s.token.rinnovato -= 8 * 86_400_000; });
  await orologio();
  await orologio();
  assert.equal(ig.rinnovi, 1);
  assert.ok(ig.tokenVisti.has('Bearer rinnovato-1'));
  assert.doesNotMatch(JSON.stringify(await leggiStato()), /rinnovato-1|iniziale/);
  assert.doesNotMatch(JSON.stringify((await chiama('GET', 'stato')).dati), /cifrato/);
  process.env.IG_TOKEN = 'nuovo';
  await orologio();
  assert.ok(ig.tokenVisti.has('Bearer nuovo'));
  process.env.IG_TOKEN = 'iniziale';
});

test('modifiche al post: riscrivi, togli foto, elimina, richieste non valide', async () => {
  const p = await conBozza([1200, 1200], [900, 900]);
  claude.risposta = { testo: 'Più corto', hashtag: [] };
  let r = await chiama('POST', `post/${p.id}/riscrivi`, { richiesta: 'più corto' });
  assert.equal(r.dati.post[0].testo, 'Più corto');
  assert.match(claude.richieste.at(-1).messages[0].content.at(-1).text, /<richiesta>\npiù corto/);
  claude.risposta = 'errore';
  r = await chiama('POST', `post/${p.id}/riscrivi`, {});
  assert.equal(r.codice, 502);
  r = await chiama('PATCH', `post/${p.id}`, { foto: [p.foto[1].id] });
  assert.deepEqual(r.dati.post[0].foto.map((f) => f.id), [p.foto[1].id]);
  assert.equal((await fetch(sito + p.foto[0].url, { headers: { cookie } })).status, 404);
  assert.equal((await chiama('PATCH', `post/${p.id}`, { foto: [] })).codice, 400);
  assert.equal((await chiama('PATCH', `post/${p.id}`, { testo: '', stato: 'coda' })).codice, 400);
  assert.equal((await chiama('DELETE', `post/${p.id}`)).dati.post.length, 0);
  assert.equal((await chiama('POST', 'foto', Buffer.from('non una foto'))).codice, 400);
  assert.equal((await chiama('POST', 'prepara', { foto: [{ id: '../stato', larghezza: 1, altezza: 1 }] })).codice, 400);
  assert.equal((await chiama('PUT', 'impostazioni', { giorni: [], ora: 9 })).codice, 400);
});

test('piano di crescita: usa i numeri veri, si spunta, funziona anche senza Instagram', async () => {
  claude.risposta = { osservazione: 'Il blu piace.', azioni: [{ titolo: 'Segui 5 ceramisti', perche: 'Sono affini', testo: null, cerca: 'gres' }] };
  let r = await chiama('POST', 'crescita');
  assert.equal(r.dati.crescita.iscritti, 120);
  assert.match(claude.richieste[0].messages[0].content[0].text, /"mi_piace":31/);
  r = await chiama('PATCH', 'crescita', { indice: 0, fatta: true });
  assert.equal(r.dati.crescita.azioni[0].fatta, true);
  assert.equal((await chiama('PATCH', 'crescita', { indice: 9, fatta: true })).codice, 404);
  ig.guasto = 'token';
  r = await chiama('POST', 'crescita');
  assert.equal(r.codice, 200);
  assert.equal(r.dati.crescita.iscritti, null);
  assert.match(claude.richieste.at(-1).messages[0].content[0].text, /\[fatta\] Segui 5 ceramisti/);
});

test('salvataggi contemporanei: non se ne perde nessuno', async () => {
  await Promise.all(Array.from({ length: 4 }, (_, i) => aggiorna((s) => { s.post.push({ id: String(i), foto: [] }); })));
  assert.equal((await leggiStato()).post.length, 4);
});

test('calendario con l’ora italiana, estate e inverno', () => {
  assert.deepEqual(adesso(new Date('2026-06-15T22:30:00Z')), { data: '2026-06-16', ora: 0 });
  assert.deepEqual(adesso(new Date('2026-12-15T22:30:00Z')), { data: '2026-12-15', ora: 23 });
  const s = { impostazioni: { attivo: true, giorni: [1, 3, 5], ora: 18 }, post: [] };
  assert.equal(eOra(s, LUNEDI_18), true);
  assert.equal(eOra(s, new Date('2026-12-14T16:30:00Z')), false); // 17:30 d'inverno
  assert.equal(eOra(s, new Date('2026-06-15T19:05:00Z')), false); // troppo tardi
  assert.equal(eOra(s, new Date('2026-06-16T16:05:00Z')), false); // martedì
  assert.equal(eOra({ ...s, impostazioni: { ...s.impostazioni, attivo: false } }, LUNEDI_18), false);
  assert.deepEqual(prossimeDate(s, 3, LUNEDI_18), ['2026-06-15', '2026-06-17', '2026-06-19']);
  const uscito = { ...s, post: [{ pubblicato: '2026-06-15T16:01:00Z' }] };
  assert.equal(eOra(uscito, LUNEDI_18), false);
  assert.deepEqual(prossimeDate(uscito, 2, LUNEDI_18), ['2026-06-17', '2026-06-19']);
});

test('immagini sempre nelle proporzioni ammesse, senza posizione GPS', async () => {
  const conGps = await sharp(await immagine(1200, 1600)).withExif({ IFD0: { Copyright: 'x' }, IFD3: { GPSLatitudeRef: 'N' } }).jpeg().toBuffer();
  assert.ok((await sharp(conGps).metadata()).exif);
  const { id } = (await chiama('POST', 'foto', conGps)).dati;
  const r = await fetch(`${sito}/api/immagine/${id}-800.jpg`, { headers: { cookie } });
  const m = await sharp(Buffer.from(await r.arrayBuffer())).metadata();
  assert.deepEqual([m.width, m.height, m.exif], [1080, 1350, undefined]);
  for (const [l, a] of [[600, 2000], [3000, 600], [1000, 1000]]) {
    const x = await sharp(await componi(await immagine(l, a), Math.min(1.91, Math.max(0.8, l / a)))).metadata();
    assert.ok(x.width / x.height >= 0.8 && x.width / x.height <= 1.91, `${x.width}x${x.height}`);
  }
});

test('piano di Claude imperfetto: nessuna foto persa o doppia', () => {
  const g = sistemaPiano(piano([[1, 1, 7]], [[1, 2]]), 4);
  assert.deepEqual(g.map((p) => p.foto.map((f) => f.numero)), [[1], [2], [3, 4]]);
  const tante = sistemaPiano(piano([Array.from({ length: 12 }, (_, i) => i + 1)]), 12);
  assert.deepEqual(tante.map((p) => p.foto.length), [10, 2]);
  assert.equal(componiTesto(' Ciao ', ['#Gres', 'fatto a mano', '#gres'], '#bottega, gres'), 'Ciao\n\n#bottega #gres #fattoamano');
});
