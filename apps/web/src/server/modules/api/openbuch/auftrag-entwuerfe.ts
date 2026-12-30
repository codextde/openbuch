import { computeInvoiceTotals } from "@haben/core";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, schema } from "../../../db/index.ts";
import { auftragEntwuerfe as t } from "../../../db/openbuch/api.ts";
import { directConfirmationSchema } from "../../rechnungen/index.ts";
import { getContact } from "../../stammdaten/index.ts";

/*
 * Vom KI-Assistenten vorbereitete Auftragsbestätigungen. Der Inhaber öffnet sie als ausgefülltes Formular, prüft und
 * schreibt fest; die Bestätigung bekommt die ID des Entwurfs, daran erkennt OpenBuch einen erledigten.
 */

export type AuftragEingabe = z.output<typeof directConfirmationSchema>;

// Mit Tabellennamen: Drizzle schreibt Spalten einer einzelnen Tabelle ohne ihn, in der Unterabfrage hieße „id“ dann die Bestätigung
const festgeschrieben = sql<boolean>`exists (select 1 from order_confirmations c where c.id = openbuch_auftrag_entwuerfe.id)`;

/** Legt den Entwurf an oder ersetzt den mit derselben Kennung; null, wenn er schon festgeschrieben ist */
export async function auftragVorbereiten(actor: string, tokenId: string, kennung: string, eingabe: AuftragEingabe) {
  return withActor(actor, async (tx) => {
    const [bisher] = await tx
      .select({ id: t.id, fertig: festgeschrieben })
      .from(t)
      .where(and(eq(t.tokenId, tokenId), eq(t.kennung, kennung)))
      .for("update");
    if (bisher?.fertig) return { id: bisher.id, neu: false, festgeschrieben: true };
    const [gespeichert] = await tx
      .insert(t)
      .values({ tokenId, kennung, eingabe })
      .onConflictDoUpdate({ target: [t.tokenId, t.kennung], set: { eingabe, verworfenAt: null, updatedAt: new Date() } })
      .returning({ id: t.id });
    return { id: gespeichert!.id, neu: !bisher, festgeschrieben: false };
  });
}

const offen = and(isNull(t.verworfenAt), sql`not ${festgeschrieben}`);

const auswahl = { id: t.id, eingabe: t.eingabe, assistent: schema.mcpTokens.name, updatedAt: t.updatedAt };
const lesen = () => db.select(auswahl).from(t).innerJoin(schema.mcpTokens, eq(schema.mcpTokens.id, t.tokenId));

/** Der Entwurf für das Formular; null, wenn er verworfen oder schon festgeschrieben ist */
export async function auftragEntwurf(id: string) {
  const [row] = await lesen().where(and(eq(t.id, id), offen));
  return row ? { ...row, eingabe: directConfirmationSchema.parse(row.eingabe) } : null;
}

/** Offene Entwürfe für die Liste der Auftragsbestätigungen, der jüngste zuerst */
export async function auftragEntwuerfe() {
  const rows = await lesen().where(offen).orderBy(desc(t.updatedAt), t.id);
  return Promise.all(
    rows.map(async ({ id, assistent, updatedAt, ...row }) => {
      const eingabe = directConfirmationSchema.parse(row.eingabe);
      const kunde = (await getContact(eingabe.contactId))?.contact.name ?? "Unbekannter Kunde";
      return { id, assistent, kunde, brutto: computeInvoiceTotals(eingabe.lines, eingabe.priceMode).gross, geaendertAm: updatedAt.toISOString() };
    }),
  );
}

export async function auftragVerwerfen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .update(t)
      .set({ verworfenAt: new Date() })
      .where(and(eq(t.id, id), offen)),
  );
}
