// Claude guarda le foto, le raggruppa in post e scrive i testi.
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { ErroreUtente } from './errori.js';

export const MASSIMO_FOTO = 20;
const FOTO_PER_POST = 10; // limite di Instagram per i caroselli
const LIMITE_TESTO = 2200;

const Testo = {
  testo: z.string().describe('Il testo del post, senza hashtag'),
  hashtag: z.array(z.string()).describe('Da 3 a 5 hashtag'),
};
const Piano = z.object({
  post: z.array(z.object({
    foto: z.array(z.object({
      numero: z.number().int().describe('Numero della foto'),
      descrizione: z.string().describe('Descrizione per chi non vede, una frase'),
    })).describe('Le foto del post, nell’ordine in cui mostrarle'),
    ...Testo,
    domanda: z.string().nullable().describe('Una cosa da chiedere al ceramista prima di pubblicare, oppure null'),
  })),
});
const Riscrittura = z.object(Testo);
const Crescita = z.object({
  osservazione: z.string().describe('Che cosa dicono i numeri, in una o due frasi'),
  azioni: z.array(z.object({
    titolo: z.string().describe('Che cosa fare, in una frase che comincia con un verbo'),
    perche: z.string().describe('Perché aiuta, una frase'),
    testo: z.string().nullable().describe('Testo pronto da copiare, oppure null'),
    cerca: z.string().nullable().describe('Una parola o un hashtag senza # da cercare su Instagram, oppure null'),
  })).describe('5 azioni'),
});

const ISTRUZIONI = `Curi il profilo Instagram di un ceramista. Scrivi i testi dei post a partire dalle sue foto.

Chi legge ama le cose fatte a mano. Il testo deve suonare come lo scriverebbe il ceramista: in italiano, in prima persona, concreto e semplice.

Come scrivere:
- Comincia da un dettaglio di questa foto: una forma, un colore, un segno delle mani, un momento del lavoro. La prima riga è l'unica visibile prima di "altro", quindi deve dire già qualcosa.
- Bastano da 2 a 5 frasi brevi. Al massimo un'emoji, e solo se serve.
- Evita le formule da pubblicità ("pezzo unico", "scopri", "l'arte di", "ogni pezzo racconta una storia") e gli elenchi di aggettivi.
- Cambia attacco e struttura rispetto ai testi recenti che ti vengono mostrati.
- Una domanda o un invito finale vanno bene solo ogni tanto, quando vengono naturali.

Attieniti ai fatti. Puoi descrivere ciò che si vede. Tipo di argilla, smalto, tecnica, temperatura, misure, prezzo, disponibilità, luoghi e aneddoti li scrivi solo se compaiono nelle note o nella presentazione del ceramista. Se un'informazione che manca renderebbe il post molto migliore, scrivi comunque un testo che stia in piedi da solo e metti la richiesta in "domanda". Usa "domanda" anche per segnalare una foto sfocata o poco adatta. Negli altri casi lascia null.

Hashtag: da 3 a 5, specifici e davvero pertinenti, in italiano o in inglese.`;

const ISTRUZIONI_GRUPPI = `Dividi le foto in post. Le foto dello stesso oggetto, o dello stesso momento di lavoro, stanno insieme in un unico post con la più bella per prima; oggetti diversi vanno in post diversi. Se le note dicono come dividerle, segui le note. Usa ogni foto una volta sola, con al massimo ${FOTO_PER_POST} foto per post.`;

const ISTRUZIONI_CRESCITA = `Aiuti un ceramista a farsi conoscere su Instagram e a trovare nuovi iscritti davvero interessati. Prepara 5 azioni per questa settimana, che farà a mano, in circa un'ora in tutto.

Scegli tra ciò che porta persone vere: seguire e commentare con attenzione profili affini (ceramisti, negozi di design, caffè e ristoranti, musei e fiere, clienti della zona), proporre una collaborazione, rispondere a chi commenta, raccontare un momento del lavoro in una storia, preparare un post che la gente salva o manda a un amico. Almeno due azioni devono riguardare chi seguire e dove cercarlo.

- Parti dai numeri, se ci sono. Con pochi post di' che è presto per trarre conclusioni.
- Non conosci i profili attivi oggi: non nominare account specifici, indica che cosa cercare nel campo "cerca" e come riconoscere un profilo adatto.
- I testi pronti sono in prima persona, brevi, con uno spazio tra parentesi quadre dove va aggiunto un dettaglio personale. Sul ceramista usa solo fatti presenti nella presentazione o nei testi.
- Niente segui-e-smetti-di-seguire, scambi di like, acquisto di iscritti, commenti tutti uguali o messaggi in serie: Instagram li punisce.

Scrivi in italiano semplice.`;

async function chiedi(formato, contenuto, istruzioni = ISTRUZIONI) {
  if (!process.env.ANTHROPIC_API_KEY || !process.env.CLAUDE_MODEL) throw new ErroreUtente('Claude non è ancora collegato: mancano ANTHROPIC_API_KEY o CLAUDE_MODEL.', 500);
  let r;
  try {
    r = await new Anthropic({ timeout: 240_000, maxRetries: 1 }).beta.messages.parse({
      model: process.env.CLAUDE_MODEL,
      max_tokens: 16000,
      system: istruzioni,
      messages: [{ role: 'user', content: contenuto }],
      output_config: { effort: 'medium', format: betaZodOutputFormat(formato) },
      // Se un filtro di sicurezza scatta per errore, risponde un modello di riserva.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    });
  } catch (e) {
    console.error('Claude:', e);
    if (e instanceof Anthropic.AuthenticationError) throw new ErroreUtente('La chiave di Claude non è valida.', 502);
    if (e instanceof Anthropic.RateLimitError) throw new ErroreUtente('Troppe richieste a Claude: riprova tra un minuto.', 502);
    if (e instanceof Anthropic.BadRequestError && /credit/i.test(e.message)) throw new ErroreUtente('Il credito di Claude è finito.', 502);
    throw new ErroreUtente('Claude non è riuscito a scrivere i testi. Riprova.', 502);
  }
  if (r.stop_reason !== 'end_turn' || !r.parsed_output) throw new ErroreUtente('Claude non è riuscito a scrivere i testi. Riprova.', 502);
  return r.parsed_output;
}

const immagine = (jpeg) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } });

const contesto = (stato) => {
  const recenti = stato.post.filter((p) => p.testo).slice(-8).map((p) => p.testo);
  return [
    stato.impostazioni.profilo && `<presentazione>\n${stato.impostazioni.profilo}\n</presentazione>`,
    recenti.length && `<testi_recenti>\n${recenti.join('\n---\n')}\n</testi_recenti>`,
  ].filter(Boolean).join('\n\n');
};

export function componiTesto(testo, hashtag, fissi = '') {
  const tutti = [...fissi.split(/[\s,]+/), ...hashtag]
    .map((h) => h.replace(/[^\p{L}\p{N}_]/gu, ''))
    .filter(Boolean)
    .map((h) => `#${h}`);
  const unici = [...new Map(tutti.map((h) => [h.toLowerCase(), h])).values()].slice(0, 10).join(' ');
  return [testo.trim().slice(0, LIMITE_TESTO - unici.length - 2), unici].filter(Boolean).join('\n\n');
}

// Rimette in regola il piano: ogni foto una volta sola, al massimo 10 per post, nessuna persa.
export function sistemaPiano(piano, quante) {
  const libere = new Set(Array.from({ length: quante }, (_, i) => i + 1));
  const gruppi = [];
  for (const p of piano.post) {
    const foto = p.foto.filter((f) => libere.delete(f.numero));
    if (foto.length) gruppi.push({ ...p, foto: foto.slice(0, FOTO_PER_POST) });
    foto.slice(FOTO_PER_POST).forEach((f) => libere.add(f.numero));
  }
  const resto = [...libere].map((numero) => ({ numero, descrizione: '' }));
  for (let i = 0; i < resto.length; i += FOTO_PER_POST) {
    gruppi.push({ foto: resto.slice(i, i + FOTO_PER_POST), testo: '', hashtag: [], domanda: 'Queste foto sono rimaste senza testo: premi "Riscrivi".' });
  }
  return gruppi;
}

export async function preparaPost(stato, immagini, nota) {
  const piano = await chiedi(Piano, [
    ...immagini.flatMap((j, i) => [{ type: 'text', text: `Foto ${i + 1}:` }, immagine(j)]),
    { type: 'text', text: [contesto(stato), nota && `<note>\n${nota}\n</note>`, ISTRUZIONI_GRUPPI].filter(Boolean).join('\n\n') },
  ]);
  return sistemaPiano(piano, immagini.length).map((p) => ({
    foto: p.foto,
    testo: componiTesto(p.testo, p.hashtag, stato.impostazioni.hashtag),
    domanda: p.domanda,
  }));
}

export async function riscrivi(stato, post, immagini, richiesta) {
  const altri = { ...stato, post: stato.post.filter((p) => p.id !== post.id) };
  const r = await chiedi(Riscrittura, [
    ...immagini.map(immagine),
    {
      type: 'text',
      text: [
        contesto(altri),
        post.nota && `<note>\n${post.nota}\n</note>`,
        post.domanda && `<domanda_fatta_al_ceramista>\n${post.domanda}\n</domanda_fatta_al_ceramista>`,
        `<testo_attuale>\n${post.testo}\n</testo_attuale>`,
        richiesta ? `Riscrivi il testo di questo post. Il ceramista dice:\n<richiesta>\n${richiesta}\n</richiesta>` : 'Riscrivi il testo di questo post partendo da un’idea diversa.',
      ].filter(Boolean).join('\n\n'),
    },
  ]);
  return componiTesto(r.testo, r.hashtag, stato.impostazioni.hashtag);
}

export const azioniCrescita = (stato, numeri) => chiedi(Crescita, [{
  type: 'text',
  text: [
    contesto(stato),
    numeri ? `<numeri>\n${JSON.stringify(numeri)}\n</numeri>` : 'I numeri del profilo non sono ancora disponibili.',
    stato.crescita && `<azioni_precedenti>\n${stato.crescita.azioni.map((a) => `${a.fatta ? '[fatta]' : '[non fatta]'} ${a.titolo}`).join('\n')}\n</azioni_precedenti>`,
    'Prepara le azioni di questa settimana.',
  ].filter(Boolean).join('\n\n'),
}], ISTRUZIONI_CRESCITA);
