// Tutto quello che riguarda le immagini.
import sharp from 'sharp';
import { ErroreUtente } from './errori.js';

// Instagram accetta nel feed solo foto tra 4:5 (verticale) e 1,91:1 (orizzontale).
const MIN = 0.8;
const MAX = 1.91;
const LARGHEZZA = 1080;
// Fino a questa differenza si ritaglia (es. le 3:4 del telefono), oltre si aggiunge lo sfondo:
// così un vaso alto non viene mai tagliato.
const RITAGLIO_MASSIMO = 0.07;

// Raddrizza, riduce e toglie i metadati (compresa la posizione GPS).
export async function normalizza(dati) {
  try {
    const { data, info } = await sharp(dati, { limitInputPixels: 80_000_000 })
      .rotate()
      .resize({ width: 1920, height: 1920, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#fff' })
      .toColorspace('srgb')
      .jpeg({ quality: 90 })
      .toBuffer({ resolveWithObject: true });
    if (Math.min(info.width, info.height) < 320) throw new ErroreUtente('Foto troppo piccola: serve almeno 320 pixel per lato.');
    return { jpeg: data, larghezza: info.width, altezza: info.height };
  } catch (e) {
    if (e instanceof ErroreUtente) throw e;
    throw new ErroreUtente('Non riesco ad aprire questa foto. Prova a esportarla in JPEG.');
  }
}

// In un carosello comanda la prima foto: Instagram usa le sue proporzioni per tutte.
export function rapportoPost(foto) {
  const r = foto[0].larghezza / foto[0].altezza;
  return Math.round(Math.min(MAX, Math.max(MIN, r)) * 1000) / 1000;
}

export async function componi(jpeg, rapporto) {
  const altezza = Math.ceil(LARGHEZZA / Math.min(MAX, Math.max(MIN, rapporto)));
  const { width, height } = await sharp(jpeg).metadata();
  const reale = width / height;
  const obiettivo = LARGHEZZA / altezza;
  const scarto = 1 - Math.min(reale, obiettivo) / Math.max(reale, obiettivo);

  if (scarto <= RITAGLIO_MASSIMO) {
    return sharp(jpeg).resize(LARGHEZZA, altezza, { fit: 'cover' }).jpeg({ quality: 90 }).toBuffer();
  }
  // Allunga i bordi della foto e li sfuma: lo sfondo continua senza stacchi.
  const { data: intera, info } = await sharp(jpeg).resize(LARGHEZZA, altezza, { fit: 'inside' }).toBuffer({ resolveWithObject: true });
  const [left, top] = [Math.floor((LARGHEZZA - info.width) / 2), Math.floor((altezza - info.height) / 2)];
  const allungata = await sharp(intera)
    .extend({ left, top, right: LARGHEZZA - info.width - left, bottom: altezza - info.height - top, extendWith: 'copy' })
    .toBuffer();
  return sharp(allungata).blur(18).composite([{ input: intera, left, top }]).jpeg({ quality: 90 }).toBuffer();
}

export const perClaude = (jpeg) =>
  sharp(jpeg).resize({ width: 1024, height: 1024, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 80 }).toBuffer();
