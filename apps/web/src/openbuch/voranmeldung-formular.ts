/** Für mitVoranmeldungFrage, wenn eine Buchung mit Datei als Formular hinausgeht (server/functions/voranmeldung-formular.ts) */
export const alsFormular =
  <T>(senden: (optionen: { data: FormData }) => Promise<T>) =>
  ({ data: { form, voranmeldungen } }: { data: { form: FormData; voranmeldungen?: string[] } }): Promise<T> => {
    // Je Sendung ein eigenes Formular: Große Dateien ersetzt der Versand darin durch Verweise, die nur einmal gelten (teil-upload)
    const kopie = new FormData();
    for (const [name, wert] of form) kopie.append(name, wert);
    if (voranmeldungen) kopie.set("voranmeldungen", JSON.stringify(voranmeldungen));
    return senden({ data: kopie });
  };
