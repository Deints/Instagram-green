# Tornio

App web per un ceramista: carica le foto, Claude scrive i testi, i post escono su Instagram da soli. Tutto in italiano, codice compreso.

- `api/index.js` → `src/app.js`: tutte le richieste. `public/`: la pagina, senza framework né build.
- `src/testi.js`: istruzioni per Claude. `src/pubblica.js`: pubblicazione e orologio (ogni ora, da `vercel.json`).
- `src/archivio.js`: un solo `stato.json` più le foto. Si modifica solo con `aggiorna()`.

Regole:
- Un post non deve mai uscire due volte: non riprovare `media_publish` alla cieca, chiedi lo stato del contenitore.
- Niente follow, like o commenti automatici: violano le regole di Instagram. La crescita passa dalle azioni a mano di `azioniCrescita`.
- I testi non inventano fatti sui pezzi.
- Il repository è pubblico: niente chiavi, foto o dati del ceramista.
- Dopo ogni modifica: `npm test`.
