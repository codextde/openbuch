import { compactIban, kontaktBankverbindungen } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { heutigerKontakt } from "../../db/openbuch/kontakte.ts";
import { steuerwege, ueberweisungen, ueberweisungPosten as postenTabelle } from "../../db/openbuch/zahlungen.ts";
import { fintsVerwerfen } from "../bank/index.ts";
import { setKontoinhaber } from "../stammdaten/index.ts";
import { auftragLaden, schrittSchreiben, type Zahlungsauftrag } from "./auftrag-stand.ts";
import { steuerwegArt } from "./steuerwege.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * „Diesen Namen übernehmen“: Die Bank des Empfängers nennt einen anderen Namen. Ein eingereichter Auftrag lässt sich nicht
 * ändern (FinTS VOP, C.10.7.1.1), deshalb bricht OpenBuch ihn ab; die Überweisung steht danach mit dem neuen Namen wieder unter
 * „Vorbereitet“. Wo der Name herkommt, entscheidet, wo er sich ändern lässt: an der freien Überweisung, am Kontakt oder beim
 * Zahlungsweg der Steuer. Bei einem Lohn und bei eigenen Konten geht es hier nicht.
 */

type Posten = typeof postenTabelle.$inferSelect;

/** Kontakt, bei dem die IBAN des Empfängers steht */
async function kontaktMitIban(q: Db | Tx, posten: Posten): Promise<string | null> {
  const { contacts: c, documents: d } = schema;
  const u = ueberweisungen;
  const [quelle] = posten.documentId
    ? await q
        .select({ id: heutigerKontakt(d.id, d.supplierContactId) })
        .from(d)
        .where(eq(d.id, posten.documentId))
    : posten.ueberweisungId
      ? await q.select({ id: u.contactId }).from(u).where(eq(u.id, posten.ueberweisungId))
      : [];
  if (!quelle?.id) return null;
  const [kontakt] = await q.select({ iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(eq(c.id, quelle.id));
  return kontakt && kontaktBankverbindungen(kontakt).some((b) => compactIban(b.iban) === posten.iban) ? quelle.id : null;
}

/** Wo sich der Name ändern lässt; null: nirgends */
async function namensort(q: Db | Tx, posten: Posten): Promise<{ frei: boolean; contactId: string | null; steuer: string | null } | null> {
  if (posten.art === "steuer") return { frei: false, contactId: null, steuer: posten.steuer };
  if (posten.art !== "frei" && posten.art !== "beleg") return null;
  const contactId = await kontaktMitIban(q, posten);
  return posten.art === "frei" || contactId ? { frei: posten.art === "frei", contactId, steuer: null } : null;
}

/** Kennungen der Überweisungen eines Auftrags, deren Name sich hier ändern lässt */
export async function namenUebernehmbar(auftrag: Zahlungsauftrag): Promise<Set<string>> {
  if (!auftrag.transferId) return new Set();
  const posten = await db.select().from(postenTabelle).where(eq(postenTabelle.transferId, auftrag.transferId));
  const orte = await Promise.all(posten.map(async (p) => ((await namensort(db, p)) ? [p.endToEndId] : [])));
  return new Set(orte.flat());
}

export async function bankNamenUebernehmen(actor: string, { id, endToEndId, vorgang }: { id: string; endToEndId: string; vorgang: string }): Promise<void> {
  const { auftrag, schritt } = await auftragLaden(id);
  const name = (schritt.abgleich?.zeilen[endToEndId] ?? schritt.abgleich?.zeilen[""])?.nameLautBank?.trim().slice(0, 70);
  if (schritt.stand !== "abgleich" || !name || !auftrag.transferId) throw new ZahlungError("Zu dieser Überweisung hat die Bank keinen anderen Namen genannt.");
  const p = postenTabelle;
  const [posten] = await db
    .select()
    .from(p)
    .where(and(eq(p.transferId, auftrag.transferId), eq(p.endToEndId, endToEndId)));
  if (!posten) throw new ZahlungError("Diese Überweisung gehört nicht zum Auftrag.");
  // Erst prüfen, dann den laufenden Dialog mit der Bank beenden
  const ort = await namensort(db, posten);
  if (!ort) throw new ZahlungError("Der Name lässt sich hier nicht ändern. Ändere ihn dort, wo er herkommt, oder sende trotzdem.");
  fintsVerwerfen(actor, vorgang);
  await withActor(actor, async (tx) => {
    await schrittSchreiben(tx, actor, auftrag, { stand: "abgebrochen", meldung: `Name von der Bank übernommen: ${name}` });
    if (ort.contactId) await setKontoinhaber(tx, ort.contactId, posten.iban, name);
    if (ort.steuer)
      await tx
        .update(steuerwege)
        .set({ empfaenger: name, updatedBy: actor, updatedAt: new Date() })
        .where(and(eq(steuerwege.steuer, steuerwegArt(ort.steuer)), eq(steuerwege.iban, posten.iban)));
    if (!ort.frei) return;
    const u = ueberweisungen;
    await tx
      .update(u)
      .set({ empfaenger: name, updatedAt: new Date() })
      .where(and(eq(u.status, "vorbereitet"), eq(u.art, "frei"), eq(u.iban, posten.iban), eq(u.empfaenger, posten.empfaenger), eq(u.betrag, posten.betrag)));
  });
}
