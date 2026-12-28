// Accesso con password, link firmati per le immagini, token di Instagram cifrato.
import { createCipheriv, createDecipheriv, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const chiave = (uso) => {
  if (!process.env.CRON_SECRET) throw new Error('Manca la variabile CRON_SECRET');
  return createHmac('sha256', process.env.CRON_SECRET).update(uso).digest();
};
const firma = (uso, testo) => createHmac('sha256', chiave(uso)).update(testo).digest('base64url');
export const uguali = (a, b) => {
  const [x, y] = [a, b].map((v) => createHmac('sha256', 'confronto').update(String(v)).digest());
  return timingSafeEqual(x, y);
};
export const impronta = (testo) => firma('impronta', testo);

// ---------- sessione ----------
const DURATA = 60 * 24 * 3600; // secondi

// La password fa parte della firma: cambiandola si esce da tutti i dispositivi.
const firmaSessione = (scade) => firma('sessione', `${scade}.${process.env.APP_PASSWORD}`);

export const passwordConfigurata = () => (process.env.APP_PASSWORD || '').length >= 12;

export function creaCookie(https) {
  const scade = Math.floor(Date.now() / 1000) + DURATA;
  return `sessione=${scade}.${firmaSessione(scade)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DURATA}${https ? '; Secure' : ''}`;
}

export function sessioneValida(cookie) {
  if (!passwordConfigurata()) return false;
  const m = /(?:^|;\s*)sessione=(\d+)\.([\w-]+)/.exec(cookie || '');
  return Boolean(m) && Number(m[1]) > Date.now() / 1000 && uguali(m[2], firmaSessione(m[1]));
}

// ---------- link delle immagini per Instagram ----------
export function firmaImmagine(percorso, durata = 6 * 3600) {
  const scade = Math.floor(Date.now() / 1000) + durata;
  return `${percorso}?scade=${scade}&firma=${firma('immagine', `${percorso}.${scade}`)}`;
}

export function immagineFirmata(url) {
  const scade = url.searchParams.get('scade') || '';
  return Number(scade) > Date.now() / 1000 && uguali(url.searchParams.get('firma'), firma('immagine', `${url.pathname}.${scade}`));
}

// ---------- token ----------
export function cifra(testo) {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', chiave('token'), iv);
  const dati = Buffer.concat([c.update(testo, 'utf8'), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), dati]).toString('base64');
}

export function decifra(cifrato) {
  const b = Buffer.from(cifrato, 'base64');
  const d = createDecipheriv('aes-256-gcm', chiave('token'), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}
