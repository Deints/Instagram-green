const $ = (id) => document.getElementById(id);
const GIORNI = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const LATO_MASSIMO = 1920;
const MASSIMO_FOTO = 20;
let stato;
let scelte = []; // { file, url, caricata }

// Crea un elemento. I testi entrano sempre come testo, mai come HTML.
function el(tag, attributi = {}, ...figli) {
  const e = Object.assign(document.createElement(tag), attributi);
  e.append(...figli.filter((f) => f !== null && f !== undefined && f !== false));
  return e;
}

let orologio;
function avvisa(testo, fisso = false) {
  clearTimeout(orologio);
  const m = $('messaggio');
  m.textContent = testo;
  m.hidePopover();
  if (testo) m.showPopover(); // riaprendolo resta sopra anche alle finestre
  if (testo && !fisso) orologio = setTimeout(() => m.hidePopover(), 5000);
}

async function chiedi(metodo, percorso, corpo) {
  const jpeg = corpo instanceof Blob;
  let r;
  try {
    r = await fetch(`/api/${percorso}`, {
      method: metodo,
      headers: corpo && { 'Content-Type': jpeg ? 'image/jpeg' : 'application/json' },
      body: corpo && (jpeg ? corpo : JSON.stringify(corpo)),
    });
  } catch {
    throw new Error('Sei senza connessione?');
  }
  const dati = await r.json().catch(() => ({}));
  if (r.status === 401 && percorso !== 'entra') mostraIngresso();
  if (!r.ok) throw new Error(dati.errore || 'Qualcosa è andato storto. Riprova.');
  return dati;
}

// Esegue un'azione tenendo spento il bottone e mostrando eventuali errori.
async function esegui(bottone, attesa, fai, fatto) {
  bottone.disabled = true;
  if (attesa) avvisa(attesa, true);
  try {
    const nuovo = await fai();
    if (nuovo?.post) { stato = nuovo; disegna(); }
    avvisa(fatto || '');
    return true;
  } catch (e) {
    avvisa(e.message);
    return false;
  } finally {
    bottone.disabled = false;
  }
}

function domanda({ titolo, testo = '', conferma, risposta = false, segnaposto = '' }) {
  const d = $('domanda');
  $('domanda-titolo').textContent = titolo;
  $('domanda-testo').textContent = testo;
  $('domanda-si').textContent = conferma;
  Object.assign($('domanda-risposta'), { hidden: !risposta, value: '', placeholder: segnaposto });
  d.returnValue = 'no';
  d.showModal();
  return new Promise((ok) => {
    d.addEventListener('close', () => ok(d.returnValue === 'si' ? { risposta: $('domanda-risposta').value } : null), { once: true });
  });
}

// ---------- ingresso ----------
function mostraIngresso() {
  $('bottega').hidden = $('apri-impostazioni').hidden = true;
  $('ingresso').hidden = false;
}
$('modulo-ingresso').addEventListener('submit', (e) => {
  e.preventDefault();
  esegui(e.submitter, 'Un attimo…', async () => {
    await chiedi('POST', 'entra', { password: $('password').value });
    $('password').value = '';
    return chiedi('GET', 'stato');
  });
});

// ---------- caricamento ----------
async function riduci(file) {
  let b;
  try {
    b = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    throw new Error(`Non riesco ad aprire "${file.name}". Prova con una foto JPEG.`);
  }
  const scala = Math.min(1, LATO_MASSIMO / Math.max(b.width, b.height));
  const tela = el('canvas', { width: Math.round(b.width * scala), height: Math.round(b.height * scala) });
  const c = tela.getContext('2d');
  c.fillStyle = '#fff';
  c.fillRect(0, 0, tela.width, tela.height);
  c.drawImage(b, 0, 0, tela.width, tela.height);
  b.close();
  return new Promise((ok) => tela.toBlob(ok, 'image/jpeg', 0.9));
}

// Sul telefono il disegno compare solo finché l'app è vuota.
const mostraVaso = () => document.querySelector('.smalto').classList.toggle('vuota', !scelte.length && !stato?.post.length);

function disegnaScelte() {
  $('provini').replaceChildren(...scelte.map((s, i) => el('img', { src: s.url, alt: `Foto ${i + 1}` })));
  $('dettagli').hidden = !scelte.length;
  $('scegli').textContent = scelte.length ? 'Cambia foto' : 'Scegli le foto';
  $('prepara').textContent = scelte.length === 1 ? 'Prepara il post' : 'Prepara i post';
  mostraVaso();
}
function svuotaScelte() {
  scelte.forEach((s) => URL.revokeObjectURL(s.url));
  scelte = [];
  $('file').value = '';
  disegnaScelte();
}
$('file').addEventListener('change', () => {
  const file = [...$('file').files];
  if (!file.length) return;
  svuotaScelte();
  scelte = file.slice(0, MASSIMO_FOTO).map((f) => ({ file: f, url: URL.createObjectURL(f) }));
  disegnaScelte();
  if (file.length > MASSIMO_FOTO) avvisa(`Posso prendere ${MASSIMO_FOTO} foto alla volta: ho tenuto le prime.`);
});
$('modulo-carica').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('file').disabled = true;
  const riuscito = await esegui($('prepara'), 'Carico le foto…', async () => {
    for (const [i, s] of scelte.entries()) {
      avvisa(`Carico la foto ${i + 1} di ${scelte.length}…`, true);
      s.caricata ??= await chiedi('POST', 'foto', await riduci(s.file));
    }
    avvisa('Guardo le foto e scrivo i testi. Ci vuole circa un minuto…', true);
    return chiedi('POST', 'prepara', { foto: scelte.map((s) => s.caricata), nota: $('nota').value });
  }, 'Fatto. Ecco i post.');
  $('file').disabled = false;
  if (!riuscito) return;
  svuotaScelte();
  $('nota').value = '';
  $(stato.post.some((p) => p.stato === 'bozza') ? 'sezione-bozze' : 'sezione-coda').scrollIntoView({ block: 'start' });
});

// ---------- post ----------
const modifica = (p, dati) => chiedi('PATCH', `post/${p.id}`, dati);

const bottone = (testo, fai, classe = '') => {
  const b = el('button', { type: 'button', textContent: testo, className: classe });
  b.addEventListener('click', () => fai(b));
  return b;
};

async function pubblicaOra(b, p, dati) {
  if (!(await domanda({ titolo: 'Pubblico adesso?', testo: 'Il post va subito su Instagram. Da qui non si può annullare.', conferma: 'Pubblica' }))) return;
  const ok = await esegui(b, 'Pubblico. Ci vuole meno di un minuto…', async () => {
    if (dati) await modifica(p, dati());
    return chiedi('POST', `post/${p.id}/pubblica`);
  }, 'Pubblicato.');
  if (!ok) await ricarica();
}

function schedaBozza(p) {
  const testo = el('textarea', { value: p.testo, maxLength: 2200, ariaLabel: 'Testo del post' });
  const attuale = () => ({ testo: testo.value });
  testo.addEventListener('change', () => {
    modifica(p, attuale()).then((n) => { stato = n; }, (e) => avvisa(e.message));
  });
  const foto = p.foto.map((f, i) => el('figure', {},
    el('img', { src: f.url, alt: f.alt, loading: 'lazy' }),
    p.foto.length > 1 && el('figcaption', {},
      el('span', { textContent: `${i + 1} di ${p.foto.length}` }),
      i > 0 && bottone('Metti prima', (b) => esegui(b, '', () => modifica(p, { ...attuale(), foto: [f.id, ...p.foto.filter((x) => x !== f).map((x) => x.id)] }))),
      bottone('Togli', (b) => esegui(b, '', () => modifica(p, { ...attuale(), foto: p.foto.filter((x) => x !== f).map((x) => x.id) }))))));
  return el('article', { className: 'post' },
    el('div', { className: 'scorri' }, ...foto),
    p.errore && el('p', { className: 'errore', textContent: p.errore }),
    p.domanda && el('p', { className: 'chiedo', textContent: p.domanda }),
    testo,
    el('div', { className: 'azioni' },
      bottone('Approva', (b) => esegui(b, '', () => modifica(p, { ...attuale(), stato: 'coda' }), 'Messo in programma.'), 'pieno'),
      bottone('Riscrivi', async (b) => {
        const r = await domanda({ titolo: 'Come lo riscrivo?', testo: p.domanda || '', conferma: 'Riscrivi', risposta: true, segnaposto: 'Per esempio: più corto, è gres e misura 22 cm. Puoi anche lasciare vuoto.' });
        if (!r) return;
        await esegui(b, 'Riscrivo…', async () => {
          await modifica(p, attuale());
          return chiedi('POST', `post/${p.id}/riscrivi`, { richiesta: r.risposta });
        }, 'Riscritto.');
      }),
      bottone('Pubblica ora', (b) => pubblicaOra(b, p, attuale)),
      bottone('Elimina', async (b) => {
        if (await domanda({ titolo: 'Elimino questo post?', testo: 'Tolgo dall’app il testo e le foto.', conferma: 'Elimina' })) await esegui(b, '', () => chiedi('DELETE', `post/${p.id}`), 'Eliminato.');
      })));
}

const formatoData = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });

function rigaCoda(p, i) {
  const quando = p.stato === 'pubblicazione' ? 'In pubblicazione…'
    : !stato.impostazioni.attivo ? 'In pausa'
      : `${formatoData.format(new Date(`${p.previsto}T12:00:00Z`))}, verso le ${stato.impostazioni.ora}`;
  return el('article', { className: 'programma' },
    el('img', { src: p.foto[0].url, alt: p.foto[0].alt, loading: 'lazy' }),
    el('div', {},
      el('strong', { textContent: quando }),
      p.errore && el('p', { className: 'errore', textContent: p.errore }),
      el('p', { textContent: p.testo }),
      p.stato === 'coda' && el('div', { className: 'azioni' },
        bottone('Modifica', (b) => esegui(b, '', () => modifica(p, { stato: 'bozza' }), 'Tornato tra quelli da approvare.')),
        i > 0 && bottone('Metti per primo', (b) => esegui(b, '', () => modifica(p, { primo: true }))),
        bottone('Pubblica ora', (b) => pubblicaOra(b, p)))));
}

function rigaAzione(a, indice) {
  const spunta = el('input', { type: 'checkbox', checked: a.fatta });
  spunta.addEventListener('change', () => esegui(spunta, '', () => chiedi('PATCH', 'crescita', { indice, fatta: spunta.checked })));
  const cerca = a.cerca?.replace(/^#/, '').trim();
  return el('article', { className: 'azione' },
    el('label', { className: 'riga' }, spunta, el('span', { textContent: a.titolo })),
    el('p', { className: 'tenue', textContent: a.perche }),
    a.testo && el('p', { className: 'chiedo', textContent: a.testo }),
    (a.testo || cerca) && el('div', { className: 'azioni' },
      a.testo && bottone('Copia il testo', () => navigator.clipboard.writeText(a.testo).then(() => avvisa('Copiato.'), () => avvisa('Non riesco a copiare: seleziona il testo.'))),
      cerca && el('a', { className: 'link', href: `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(cerca)}`, target: '_blank', rel: 'noopener', textContent: `Cerca “${cerca}”` })));
}
$('prepara-azioni').addEventListener('click', (e) => esegui(e.target, 'Preparo le azioni. Ci vuole circa un minuto…', () => chiedi('POST', 'crescita'), 'Fatto.'));

function disegna() {
  $('ingresso').hidden = true;
  $('bottega').hidden = $('apri-impostazioni').hidden = false;
  const per = (...s) => stato.post.filter((p) => s.includes(p.stato));
  const sezioni = [
    ['bozze', per('bozza').map(schedaBozza)],
    ['coda', [...per('pubblicazione'), ...per('coda')].map(rigaCoda)],
    ['usciti', per('pubblicato').sort((a, b) => b.pubblicato.localeCompare(a.pubblicato)).map((p) => {
      const img = el('img', { src: p.foto[0].url, alt: p.foto[0].alt, loading: 'lazy' });
      return p.link ? el('a', { href: p.link, target: '_blank', rel: 'noopener' }, img) : img;
    })],
  ];
  for (const [nome, elementi] of sezioni) {
    $(nome).replaceChildren(...elementi);
    $(`sezione-${nome}`).hidden = !elementi.length;
  }
  const c = stato.crescita;
  if (c) $('osservazione').textContent = [c.iscritti !== null && `${c.iscritti} iscritti.`, c.osservazione].filter(Boolean).join(' ');
  $('azioni').replaceChildren(...(c?.azioni ?? []).map(rigaAzione));
  $('prepara-azioni').textContent = c ? 'Preparane di nuove' : 'Prepara le azioni';
  mostraVaso();
  const avvisi = [stato.mancano.length && `Manca ancora da collegare: ${stato.mancano.join(', ')}.`, stato.avviso].filter(Boolean);
  $('avviso').textContent = avvisi.join(' ');
  $('avviso').hidden = !avvisi.length;
}

async function ricarica() {
  try {
    stato = await chiedi('GET', 'stato');
    disegna();
  } catch (e) {
    if ($('ingresso').hidden) avvisa(e.message);
  }
}

// ---------- impostazioni ----------
$('giorni').append(...[1, 2, 3, 4, 5, 6, 0].map((g) => el('label', {}, el('input', { type: 'checkbox', value: g }), GIORNI[g])));
$('ora').append(...Array.from({ length: 15 }, (_, i) => el('option', { value: i + 7, textContent: `${i + 7}:00` })));
$('apri-impostazioni').addEventListener('click', () => {
  const i = stato.impostazioni;
  for (const c of ['attivo', 'automatico']) $(c).checked = i[c];
  for (const c of ['ora', 'profilo', 'hashtag']) $(c).value = i[c];
  for (const g of $('giorni').querySelectorAll('input')) g.checked = i.giorni.includes(Number(g.value));
  $('collegamento').textContent = 'Controllo Instagram…';
  chiedi('GET', 'instagram').then((r) => `Collegato a @${r.nome}`, (e) => e.message).then((t) => { $('collegamento').textContent = t; });
  $('impostazioni').showModal();
});
$('chiudi-impostazioni').addEventListener('click', () => $('impostazioni').close());
$('modulo-impostazioni').addEventListener('submit', async (e) => {
  e.preventDefault();
  const ok = await esegui(e.submitter, '', () => chiedi('PUT', 'impostazioni', {
    attivo: $('attivo').checked,
    automatico: $('automatico').checked,
    giorni: [...$('giorni').querySelectorAll('input:checked')].map((g) => Number(g.value)),
    ora: Number($('ora').value),
    profilo: $('profilo').value,
    hashtag: $('hashtag').value,
  }), 'Salvato.');
  if (ok) $('impostazioni').close();
});

disegnaScelte();
ricarica();
