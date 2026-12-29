# Tornio

Carichi le foto delle ceramiche, l'app fa il resto: le divide in post, scrive i testi e li pubblica su Instagram.

## Come si usa

1. **Carica** fino a 20 foto. Se vuoi, aggiungi una nota (materiale, misure, prezzo).
2. **Claude guarda le foto**, mette insieme quelle dello stesso pezzo e scrive testo e hashtag. Se gli manca un'informazione, la chiede: non inventa.
3. **Approva**, correggi o fai riscrivere.
4. **I post approvati escono da soli**, uno al giorno, nei giorni e all'ora scelti (all'inizio lunedì, mercoledì e venerdì verso le 18).

Nelle impostazioni puoi togliere il passaggio 3: i post vanno in programma da soli, tranne quelli su cui Claude ha un dubbio.

## Trovare nuovi iscritti

In *Fatti trovare*, Claude guarda i numeri del profilo e prepara cinque azioni per la settimana: chi seguire e dove cercarlo, testi pronti per commenti e proposte. Le fai tu, a mano. L'app non segue nessuno in automatico: l'API ufficiale non lo permette e i programmi che lo fanno portano al blocco dell'account.

## Metterla online

Servono circa 30 minuti, una volta sola.

1. **Instagram.** L'account del ceramista deve essere *professionale* (Creator o Business). Su [developers.facebook.com](https://developers.facebook.com) crea un'app di tipo Business, apri *Instagram → API setup with Instagram business login*, collega l'account e premi *Generate token*. Servono i permessi `instagram_business_basic` e `instagram_business_content_publish`.
2. **Claude.** Crea una chiave su [platform.claude.com](https://platform.claude.com) e carica un po' di credito.
3. **Vercel.** Importa questo repository, poi in *Storage* crea un archivio **Blob privato** e collegalo al progetto.
4. **Variabili.** In *Settings → Environment Variables* inserisci quelle elencate in `.env.example`. Poi ripubblica.
5. Apri il sito, entra con la password e compila le impostazioni: più cose sai dire del ceramista, migliori sono i testi.

Le chiavi vanno solo nelle variabili di Vercel, mai nel codice né in chat.

## Buono a sapersi

- La chiave di Instagram dura 60 giorni e si rinnova da sola. Se smette di funzionare, compare un avviso nell'app.
- Instagram accetta foto tra 4:5 e 1,91:1. Quelle del telefono vengono rifilate appena; a quelle più strette si allunga lo sfondo, così il pezzo non viene mai tagliato.
- Dalle foto si tolgono i metadati, compresa la posizione.
- Se la connessione cade durante la pubblicazione, l'app chiede a Instagram se il post è uscito: non lo pubblica due volte.
- Non fa: Reel, storie, risposte ai commenti.

## Per chi sviluppa

```
npm install
cp .env.example .env   # e compilalo
npm run dev            # http://localhost:3000
npm test               # finto Instagram e finto Claude, nessun account vero
```

Dal computer si può provare tutto tranne la pubblicazione: Instagram deve poter scaricare le foto da un indirizzo pubblico.
