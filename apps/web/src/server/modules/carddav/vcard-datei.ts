import { kontaktwege } from "@haben/core";
import { kontakteFuerExport } from "../stammdaten/index.ts";
import { kontaktKarte, personKarte } from "./vcard.ts";

/** Kontakte und ihre aktiven Personen als eine vCard-Datei, dieselben Karten wie im Adressbuch; Version 3.0 lesen alle Programme */
export async function kontakteAlsVcard(ids: readonly string[] | null): Promise<string> {
  return (await kontakteFuerExport(ids))
    .flatMap((k) => [kontaktKarte({ ...k, kommunikation: kontaktwege(k) }), ...k.personen.map((person) => personKarte({ ...person, firma: k.name }))])
    .join("");
}
