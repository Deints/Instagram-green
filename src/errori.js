// Errore con un messaggio pensato per essere letto da chi usa l'app.
export class ErroreUtente extends Error {
  constructor(messaggio, stato = 400) {
    super(messaggio);
    this.stato = stato;
  }
}
