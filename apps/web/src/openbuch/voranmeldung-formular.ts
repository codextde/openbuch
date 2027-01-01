/** Für mitVoranmeldungFrage, wenn eine Buchung mit Datei als Formular hinausgeht (server/functions/voranmeldung-formular.ts) */
export const alsFormular =
  <T>(senden: (optionen: { data: FormData }) => Promise<T>) =>
  ({ data: { form, voranmeldungen } }: { data: { form: FormData; voranmeldungen?: string[] } }): Promise<T> => {
    if (voranmeldungen) form.set("voranmeldungen", JSON.stringify(voranmeldungen));
    return senden({ data: form });
  };
