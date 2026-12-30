import { aktiveBankverbindungen, compactIban, formatEuro, kontaktBankverbindungen } from "@haben/core";
import { and, eq, inArray } from "drizzle-orm";
import { documentNotCancelled } from "../../db/document-cancelled.ts";
import { schema, type Tx } from "../../db/index.ts";
import { steuerwege, ueberweisungen, ueberweisungPosten } from "../../db/openbuch/zahlungen.ts";
import { assertZieleGelten, lohnzahlungenPlanen, openAmount } from "../bank/index.ts";
import { ustvaPosten } from "../umsatzsteuer/index.ts";
import type { Zahlungsauftrag } from "./auftrag-stand.ts";
import { nurEineErzeugung } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { steuerwegArt } from "./steuerwege.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Zwischen Anlegen und Senden können Tage liegen, bis eine zweite Person freigibt oder die Bank wieder erreichbar ist. In der
 * Transaktion, die „gesendet“ festhält, prüft OpenBuch deshalb noch einmal, ob jede Überweisung noch offen ist und noch an
 * dieselbe IBAN geht. Geändert wird am Auftrag nichts: Er lässt sich nur verwerfen und neu anlegen.
 */

type Posten = typeof ueberweisungPosten.$inferSelect;

const GEAENDERT = "Die Bankverbindung hat sich seit dem Anlegen geändert";

async function belege(tx: Tx, posten: readonly Posten[]): Promise<void> {
  if (posten.length === 0) return;
  const ids = posten.map((p) => p.documentId!);
  const d = schema.documents;
  const gueltig = await tx
    .select({ id: d.id })
    .from(d)
    .where(and(inArray(d.id, ids), eq(d.status, "gebucht"), documentNotCancelled()));
  const items = schema.sepaTransferItems;
  const abzuege = await tx
    .select({ endToEndId: items.endToEndId, skonto: items.skonto })
    .from(items)
    .where(
      inArray(
        items.endToEndId,
        posten.map((p) => p.endToEndId),
      ),
    );
  for (const p of posten) {
    if (!gueltig.some((g) => g.id === p.documentId)) throw new ZahlungError(`${p.empfaenger}: Der Beleg ist inzwischen storniert.`);
    const noetig = p.betrag + (abzuege.find((a) => a.endToEndId === p.endToEndId)?.skonto ?? 0);
    const rest = await openAmount(p.documentId!, tx);
    if (rest < noetig)
      throw new ZahlungError(`${p.empfaenger}: Offen sind nur noch ${formatEuro(Math.max(rest, 0))}, der Auftrag lautet auf ${formatEuro(p.betrag)}.`);
  }
  await assertZieleGelten(
    tx,
    posten.map((p) => ({
      documentId: p.documentId!,
      supplierName: p.empfaenger,
      skonto: 0,
      transaction: { endToEndId: p.endToEndId, amount: p.betrag, creditor: { name: p.empfaenger, iban: p.iban }, remittance: p.zweck },
    })),
  );
}

async function loehne(tx: Tx, posten: readonly Posten[]): Promise<void> {
  if (posten.length === 0) return;
  // Wirft, wenn eine Abrechnung storniert ist
  const jetzt = await lohnzahlungenPlanen(
    posten.map((p) => p.payslipId!),
    tx,
  );
  for (const p of posten) {
    const { transaction } = jetzt.find((j) => j.payslipId === p.payslipId)!;
    if (transaction.creditor.iban !== p.iban) throw new ZahlungError(`${p.empfaenger}: ${GEAENDERT}.`);
    if (transaction.amount !== p.betrag) throw new ZahlungError(`${p.empfaenger}: Der auszuzahlende Betrag ist jetzt ${formatEuro(transaction.amount)}.`);
  }
}

async function steuern(tx: Tx, posten: readonly Posten[]): Promise<void> {
  if (posten.length === 0) return;
  const wege = await tx.select().from(steuerwege).where(eq(steuerwege.ueberweisung, true));
  const anmeldungen = posten.some((p) => p.steuer!.startsWith("ust:")) ? (await ustvaPosten(tx)).posten : [];
  for (const p of posten) {
    const [art, vatReturnId] = p.steuer!.split(":");
    if (wege.find((w) => w.steuer === steuerwegArt(p.steuer!))?.iban !== p.iban) throw new ZahlungError(`${p.empfaenger}: ${GEAENDERT}.`);
    if (art !== "ust") continue;
    const offen = anmeldungen.find((a) => a.vatReturnId === vatReturnId)?.offen ?? 0;
    if (offen < p.betrag) throw new ZahlungError(`${p.empfaenger}: Zu dieser Voranmeldung sind nur noch ${formatEuro(Math.max(offen, 0))} offen.`);
  }
}

async function freie(tx: Tx, posten: readonly Posten[]): Promise<void> {
  if (posten.length === 0) return;
  const { contacts: c, bankAccounts: b } = schema;
  const u = ueberweisungen;
  const vorlagen = await tx
    .select({ id: u.id, iban: c.iban, bankverbindungen: c.bankverbindungen })
    .from(u)
    .innerJoin(c, eq(c.id, u.contactId))
    .where(
      inArray(
        u.id,
        posten.flatMap((p) => p.ueberweisungId ?? []),
      ),
    );
  for (const p of posten) {
    const kontakt = vorlagen.find((v) => v.id === p.ueberweisungId);
    const hat = (liste: readonly { iban: string }[]) => liste.some((x) => compactIban(x.iban) === p.iban);
    // Eine IBAN, die der Kontakt nie kannte, hat die Person so eingegeben; eine deaktivierte gilt nicht mehr
    if (kontakt && hat(kontaktBankverbindungen(kontakt)) && !hat(aktiveBankverbindungen(kontakt)))
      throw new ZahlungError(`${p.empfaenger}: Die Bankverbindung ist im Kontakt deaktiviert.`);
    if (!p.nachKontoId) continue;
    const [konto] = await tx.select().from(b).where(eq(b.id, p.nachKontoId));
    if (konto?.iban !== p.iban || konto.closedOn || konto.excludedAt) throw new ZahlungError(`${p.empfaenger}: Das Zielkonto hat sich geändert.`);
  }
}

/** Wirft, wenn etwas aus dem Auftrag nicht mehr hinausgehen darf; läuft in der Transaktion, die „gesendet“ festhält */
export async function auftragPruefen(tx: Tx, auftrag: Zahlungsauftrag): Promise<void> {
  await nurEineErzeugung(tx);
  const p = ueberweisungPosten;
  const posten = auftrag.transferId ? await tx.select().from(p).where(eq(p.transferId, auftrag.transferId)) : [];
  const ziele = [...posten, ...(auftrag.art === "dauerauftrag" && auftrag.dauerauftrag ? [auftrag.dauerauftrag] : [])];
  const gesperrt = await gesperrteIbans(
    ziele.map((z) => z.iban),
    tx,
  );
  for (const { empfaenger, iban } of ziele) {
    const grund = gesperrt.get(compactIban(iban));
    if (grund !== undefined) throw new ZahlungError(`${empfaenger}: ${sperrText(grund)}.`);
  }
  const nach = (art: Posten["art"]) => posten.filter((x) => x.art === art);
  await belege(tx, nach("beleg"));
  await loehne(tx, nach("lohn"));
  await steuern(tx, nach("steuer"));
  await freie(tx, [...nach("frei"), ...nach("eigen")]);
}
