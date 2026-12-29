import { asc } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { kontaktangaben, personenangaben } from "../../db/openbuch/kontakte.ts";
import { geprueft } from "../../errors.ts";

/* Zusätzliche Angaben der Kontakte und Ansprechpartner beim Umzug; dieselben ids wie die Kontakte und Personen der Datei */

const personSchema = z.object({ id: z.uuid(), anrede: z.string().max(25), titel: z.string(), vorname: z.string(), nachname: z.string() });
const kontaktSchema = personSchema.extend({
  steuernummer: z.string(),
  gln: z.string(),
  systemkontakt: z.enum(["laufkundschaft"]).nullable(),
  zusammengefuehrtIn: z.uuid().nullable(),
  datevKontakt: z.uuid().nullable().default(null),
});

export async function kontaktangabenLesen(tx: Pick<Tx, "select">) {
  return {
    kontaktangaben: await tx.select().from(kontaktangaben).orderBy(asc(kontaktangaben.id)),
    personenangaben: await tx.select().from(personenangaben).orderBy(asc(personenangaben.id)),
  };
}

export async function kontaktangabenUebernehmen(tx: Tx, datei: { kontaktangaben: unknown[]; personenangaben: unknown[] }): Promise<void> {
  const kontakte = datei.kontaktangaben.map((zeile) => geprueft(kontaktSchema, zeile, "Angaben am Kontakt"));
  if (kontakte.length > 0) await tx.insert(kontaktangaben).values(kontakte);
  const personen = datei.personenangaben.map((zeile) => geprueft(personSchema, zeile, "Angaben am Ansprechpartner"));
  if (personen.length > 0) await tx.insert(personenangaben).values(personen);
}
