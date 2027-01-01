import { z } from "zod";
import { voranmeldungenSchema } from "./schemas.ts";

/** voranmeldungenSchema für ein Formular mit Datei: dort als JSON im Feld `voranmeldungen` (openbuch/voranmeldung-formular.ts) */
export function voranmeldungenAus(form: FormData): string[] | undefined {
  const text = z.string().max(10_000).nullable().parse(form.get("voranmeldungen"));
  return voranmeldungenSchema.parse({ voranmeldungen: text === null ? undefined : JSON.parse(text) }).voranmeldungen;
}
