import { land } from "../../../lib/land.ts";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { kontaktangaben as tabelle } from "../../db/openbuch/kontakte.ts";
import { eq, sql } from "drizzle-orm";
import { insertContact } from "./contacts.ts";
import { laufkundschaftId } from "./kontaktangaben.ts";

/** Kontakt der Laufkundschaft, beim ersten Mal angelegt; gleichzeitige Aufrufe bekommen denselben */
export async function laufkundschaftAnlegen(tx: Tx): Promise<string> {
  const vorhanden = await laufkundschaftId(tx);
  if (vorhanden) return vorhanden;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch_laufkundschaft'))`);
  const inzwischen = await laufkundschaftId(tx);
  if (inzwischen) return inzwischen;
  const contact = await insertContact(
    tx,
    { name: "Laufkundschaft", kundennummer: "", strasse: "", plz: "", ort: "", land: land.inland, ustId: "", leitwegId: "", defaultFormat: null },
    { vergeben: false },
  );
  await tx.insert(tabelle).values({ id: contact.id, systemkontakt: "laufkundschaft" });
  return contact.id;
}

/** Laufkundschaft für die Auswahl im Editor, archiviert wieder eingeblendet */
export async function laufkundschaftFuerBeleg(actor: string) {
  return withActor(actor, async (tx) => {
    const id = await laufkundschaftAnlegen(tx);
    const { contacts } = schema;
    const [contact] = await tx.select().from(contacts).where(eq(contacts.id, id));
    if (contact!.archivedAt) await tx.update(contacts).set({ archivedAt: null }).where(eq(contacts.id, id));
    return { id, name: contact!.name };
  });
}
