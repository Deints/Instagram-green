// Giorni e orari, sempre con l'ora italiana.
const FUSO = 'Europe/Rome';
const FINESTRA_ORE = 3; // se un passaggio dell'orologio salta, si recupera entro 3 ore

const formato = new Intl.DateTimeFormat('en-CA', {
  timeZone: FUSO, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
});

export function adesso(istante = new Date()) {
  const p = Object.fromEntries(formato.formatToParts(istante).map((x) => [x.type, x.value]));
  return { data: `${p.year}-${p.month}-${p.day}`, ora: Number(p.hour) };
}

const giornoSettimana = (data) => new Date(`${data}T12:00:00Z`).getUTCDay();
const giornoDopo = (data) => new Date(Date.parse(`${data}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

const pubblicatoIn = (stato, data) => stato.post.some((p) => p.pubblicato && adesso(new Date(p.pubblicato)).data === data);

// È il momento di pubblicare il prossimo post in coda?
export function eOra(stato, istante = new Date()) {
  const { attivo, giorni, ora: scelta } = stato.impostazioni;
  const { data, ora } = adesso(istante);
  return attivo && giorni.includes(giornoSettimana(data)) && ora >= scelta && ora < scelta + FINESTRA_ORE && !pubblicatoIn(stato, data);
}

// Date previste (AAAA-MM-GG) per i prossimi `quante` post in coda.
export function prossimeDate(stato, quante, istante = new Date()) {
  const { giorni, ora: scelta } = stato.impostazioni;
  if (!giorni.length) return [];
  const { data: oggi, ora } = adesso(istante);
  const date = [];
  let data = ora < scelta + FINESTRA_ORE && !pubblicatoIn(stato, oggi) ? oggi : giornoDopo(oggi);
  while (date.length < quante) {
    if (giorni.includes(giornoSettimana(data))) date.push(data);
    data = giornoDopo(data);
  }
  return date;
}
