import { compactIban, kontaktBankverbindungen } from "@haben/core";
import { and, eq, sql } from "drizzle-orm";
import { withActor } from "../../db/actor.ts";
import { schema, type Tx } from "../../db/index.ts";
import { ueberweisungen, ueberweisungPosten as postenTabelle } from "../../db/openbuch/zahlungen.ts";
import { fintsVerwerfen, zuletztAbgerufen } from "../bank/index.ts";
import { setKontoinhaber } from "../stammdaten/index.ts";
import { abgebrochenOderUnklar, auftragLaden, schrittFesthalten, schrittSchreiben, type Zahlungsauftrag } from "./auftrag-stand.ts";
import { ueberweisungPosten } from "./posten.ts";
import { ZahlungError } from "./zahlung-error.ts";

/** Verwirft einen Auftrag, solange die Bank nichts ausführt; wartet sie auf die Freigabe in der App, bleibt er unklar */
export async function auftragAbbrechen(actor: string, { id, vorgang }: { id: string; vorgang?: string | undefined }): Promise<{ unklar: boolean }> {
  if (vorgang) fintsVerwerfen(actor, vorgang);
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand === "gesendet") throw new ZahlungError("OpenBuch spricht gerade mit der Bank. Warte auf ihre Antwort.");
  const neu = schritt.stand === "vorbereitet" ? { stand: "abgebrochen" as const, meldung: "Nicht gesendet." } : abgebrochenOderUnklar(schritt);
  await schrittFesthalten(actor, auftrag, neu);
  return { unklar: neu.stand === "unklar" };
}

/** So lange sperrt OpenBuch einen unklaren Auftrag mindestens: Manche Banken buchen erst Minuten später */
const SPERRE_MS = 15 * 60 * 1000;

/** Warum sich ein unklarer Auftrag noch nicht als „nicht ausgeführt“ schließen lässt; null, wenn nichts dagegen spricht */
export async function klaerungsHindernis(auftrag: Zahlungsauftrag, unklarSeit: Date, now: Date): Promise<string | null> {
  if (now.getTime() - unklarSeit.getTime() < SPERRE_MS) return "Warte mindestens 15 Minuten: Manche Banken buchen erst später.";
  const abruf = await zuletztAbgerufen(auftrag.bankAccountId);
  if (!abruf || abruf.getTime() - unklarSeit.getTime() < SPERRE_MS)
    return "Rufe zuerst die Umsätze des Kontos ab, frühestens 15 Minuten nach dem Senden. Erst sie zeigen, ob die Bank ausgeführt hat.";
  if (!auftrag.transferId) return null;
  const posten = await ueberweisungPosten(sql`u.transfer_id = ${auftrag.transferId}`);
  return posten.some((p) => p.stand === "gefunden") ? "Mindestens eine Überweisung steht im Kontoauszug, die Bank hat den Auftrag also ausgeführt." : null;
}

/** Entscheidet über einen unklaren Auftrag; das macht immer die Person, nie OpenBuch */
export async function auftragKlaeren(actor: string, { id, ausgefuehrt }: { id: string; ausgefuehrt: boolean }, now = new Date()): Promise<void> {
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand !== "unklar") throw new ZahlungError("Dieser Auftrag ist nicht mehr unklar. Lade die Seite neu.");
  const hindernis = ausgefuehrt ? null : await klaerungsHindernis(auftrag, schritt.createdAt, now);
  if (hindernis) throw new ZahlungError(hindernis);
  await schrittFesthalten(actor, auftrag, { stand: ausgefuehrt ? "ausgefuehrt" : "nicht_ausgefuehrt", meldung: "Von Hand geklärt." });
}

/** Trägt den Namen am Kontakt ein, dem die IBAN gehört; ohne passende Bankverbindung ändert sich dort nichts */
async function amKontakt(tx: Tx, iban: string, documentId: string | null, contactId: string | null, name: string): Promise<boolean> {
  const c = schema.contacts;
  const [beleg] = documentId
    ? await tx.select({ id: schema.documents.supplierContactId }).from(schema.documents).where(eq(schema.documents.id, documentId))
    : [];
  const id = contactId ?? beleg?.id;
  if (!id) return false;
  const [kontakt] = await tx.select({ iban: c.iban, bankverbindungen: c.bankverbindungen }).from(c).where(eq(c.id, id));
  if (!kontakt || !kontaktBankverbindungen(kontakt).some((b) => compactIban(b.iban) === iban)) return false;
  await setKontoinhaber(tx, id, iban, name);
  return true;
}

/**
 * Übernimmt den Namen, den die Bank des Empfängers nennt. Ein eingereichter Auftrag lässt sich nicht ändern (FinTS VOP,
 * C.10.7.1.1), deshalb bricht OpenBuch ihn ab; die Überweisung steht danach mit dem neuen Namen wieder unter „Vorbereitet“.
 */
export async function bankNamenUebernehmen(actor: string, { id, endToEndId, vorgang }: { id: string; endToEndId: string; vorgang: string }): Promise<void> {
  const { auftrag, schritt } = await auftragLaden(id);
  const zeile = schritt.abgleich?.zeilen[endToEndId] ?? schritt.abgleich?.zeilen[""];
  const name = zeile?.nameLautBank?.trim();
  if (schritt.stand !== "abgleich" || !name || !auftrag.transferId) throw new ZahlungError("Zu dieser Überweisung hat die Bank keinen anderen Namen genannt.");
  fintsVerwerfen(actor, vorgang);
  await withActor(actor, async (tx) => {
    const p = postenTabelle;
    const [posten] = await tx
      .select()
      .from(p)
      .where(and(eq(p.transferId, auftrag.transferId!), eq(p.endToEndId, endToEndId)));
    if (!posten) throw new ZahlungError("Diese Überweisung gehört nicht zum Auftrag.");
    await schrittSchreiben(tx, actor, auftrag, { stand: "abgebrochen", meldung: `Name von der Bank übernommen: ${name}` });
    const u = ueberweisungen;
    const [alt] = posten.ueberweisungId ? await tx.select({ contactId: u.contactId }).from(u).where(eq(u.id, posten.ueberweisungId)) : [];
    const gespeichert = await amKontakt(tx, posten.iban, posten.documentId, alt?.contactId ?? null, name);
    if (posten.art === "frei")
      await tx
        .update(u)
        .set({ empfaenger: name.slice(0, 70), updatedAt: new Date() })
        .where(and(eq(u.status, "vorbereitet"), eq(u.art, "frei"), eq(u.iban, posten.iban), eq(u.empfaenger, posten.empfaenger), eq(u.betrag, posten.betrag)));
    else if (!gespeichert) throw new ZahlungError("Der Name lässt sich nur am Kontakt ändern, und dort steht diese IBAN nicht. Trage sie im Kontakt ein.");
  });
}
