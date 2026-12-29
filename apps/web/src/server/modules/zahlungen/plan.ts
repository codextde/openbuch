import { addDays, type SepaTransaction, skontoOffer } from "@haben/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../../db/index.ts";
import { ueberweisungPosten as postenTabelle } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import {
  assertZieleGelten,
  belegpositionenSpeichern,
  belegzahlungenPlanen,
  type GeplanteBelegzahlung,
  type GeplanteLohnzahlung,
  lohnpositionenSpeichern,
  lohnzahlungenPlanen,
  newId,
} from "../bank/index.ts";
import { terminFuer, vorbereiteteZahlungen } from "./liste.ts";
import { ueberweisungenJeBeleg, ueberwieseneLoehne, unterwegs } from "./posten.ts";
import { gesperrteIbans, sperrText } from "./sperrliste.ts";
import { steuernUnterwegs } from "./steuerzeilen.ts";
import { alsErzeugtMerken } from "./vorbereiten.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Zahlungszeile } from "./zeile.ts";

/* Aus der Auswahl unter „Vorbereitet“ werden Überweisungen, für die Datei wie für das Senden an die Bank */

export const auswahlSchema = z.object({
  bankAccountId: z.uuid(),
  executionDate: z.iso.date(),
  /** Jede Überweisung an ihrem eigenen Termin: Fälligkeit bzw. letzter Tag der Skontofrist */
  terminJeZahlung: z.boolean().default(false),
  /** Auch Belege, deren offener Betrag schon unterwegs ist */
  trotzdem: z.boolean().default(false),
  items: z
    .array(z.object({ key: z.string().min(1).max(200), skonto: z.boolean().default(false) }))
    .min(1, "Keine Überweisung ausgewählt")
    .max(500, "Höchstens 500 Überweisungen in einer Datei")
    .refine((items) => new Set(items.map((i) => i.key)).size === items.length, "Eine Überweisung ist doppelt ausgewählt"),
});

export type Auswahl = z.output<typeof auswahlSchema>;

export interface PlanPosition {
  zeile: Zahlungszeile;
  transaction: SepaTransaction;
  ausfuehrung: string;
  beleg: GeplanteBelegzahlung | null;
  lohn: GeplanteLohnzahlung | null;
}

/** „ust:<Voranmeldung>“ oder „est:2027-03-10“ */
const steuerSchluessel = (zeile: Zahlungszeile): string | null => (zeile.art === "steuer" ? zeile.key.slice("steuer:".length) : null);

function skontoFrist(zeile: Zahlungszeile, executionDate: string): string | null {
  const { beleg } = zeile;
  return beleg?.documentDate ? (skontoOffer(beleg.skontoTerms, beleg.documentDate, executionDate, beleg.offen)?.until ?? null) : null;
}

/** Warum die Zeile von diesem Konto nicht überwiesen werden kann */
function hindernis(zeile: Zahlungszeile, { bankAccountId, trotzdem }: Auswahl): string | null {
  if (zeile.problem) return zeile.problem;
  if (zeile.vonKonto && zeile.vonKonto.id !== bankAccountId) return `vorbereitet vom Konto ${zeile.vonKonto.name}, wähle es als Auftraggeberkonto`;
  if (zeile.beleg && zeile.beleg.unterwegs + zeile.betrag > zeile.beleg.offen && !trotzdem) return "der offene Betrag ist schon unterwegs";
  return null;
}

export async function planen(auswahl: Auswahl, now: Date): Promise<PlanPosition[]> {
  const heute = today(now);
  const zeilen = new Map((await vorbereiteteZahlungen(now)).map((z) => [z.key, z]));
  const gewaehlt = auswahl.items.map((item) => ({ ...item, zeile: zeilen.get(item.key) }));
  const problems = gewaehlt.flatMap(({ zeile }) => {
    if (!zeile) return ["Eine gewählte Überweisung ist nicht mehr offen."];
    const grund = hindernis(zeile, auswahl);
    return grund ? [`${zeile.titel}: ${grund}`] : [];
  });
  if (problems.length > 0) throw new ZahlungError([...new Set(problems)].join(" "));
  const positionen = gewaehlt.map(({ skonto, zeile }) => {
    const frist = skonto ? skontoFrist(zeile!, auswahl.executionDate) : null;
    const eigener = auswahl.terminJeZahlung ? (terminFuer(frist, heute) ?? zeile!.ausfuehrung) : null;
    return { zeile: zeile!, skonto, ausfuehrung: eigener ?? auswahl.executionDate };
  });
  const belege = await belegzahlungenPlanen(
    positionen.flatMap(({ zeile, skonto, ausfuehrung }) =>
      zeile.beleg
        ? [
            {
              documentId: zeile.beleg.documentId,
              skonto,
              betrag: zeile.betrag === zeile.beleg.offen ? undefined : zeile.betrag,
              zweck: zeile.zweck,
              ausfuehrung,
            },
          ]
        : [],
    ),
    auswahl.executionDate,
  );
  const loehne = await lohnzahlungenPlanen(positionen.flatMap(({ zeile }) => (zeile.art === "lohn" ? [zeile.key.slice("lohn:".length)] : [])));
  return positionen.map(({ zeile, ausfuehrung }) => {
    const beleg = belege.find((b) => b.documentId === zeile.beleg?.documentId) ?? null;
    const lohn = loehne.find((l) => `lohn:${l.payslipId}` === zeile.key) ?? null;
    const eigene: SepaTransaction = {
      endToEndId: newId(),
      amount: zeile.betrag,
      creditor: { name: zeile.empfaenger, iban: zeile.iban ?? "", ...(zeile.bic ? { bic: zeile.bic } : {}) },
      remittance: zeile.zweck || (zeile.art === "eigen" ? "Umbuchung" : ""),
    };
    const transaction = { ...(beleg?.transaction ?? lohn?.transaction ?? eigene), executionDate: ausfuehrung };
    return { zeile, ausfuehrung, beleg: beleg && { ...beleg, transaction }, lohn: lohn && { ...lohn, transaction }, transaction };
  });
}

/** Das früheste Datum steht als Ausführungsdatum an der Datei */
export const fruehestes = (plan: readonly PlanPosition[]): string => plan.map((p) => p.ausfuehrung).sort()[0]!;

/**
 * Prüft in der schreibenden Transaktion noch einmal, was seit dem Planen anders sein kann. Immer nur eine Erzeugung läuft
 * zugleich, sonst überwiesen zwei Fenster denselben Beleg.
 */
export async function planPruefen(tx: Tx, plan: readonly PlanPosition[], now: Date): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('openbuch_ueberweisungen'))`);
  if (plan.some((p) => p.ausfuehrung < today(now) || p.ausfuehrung > addDays(today(now), 365)))
    throw new ZahlungError("Das Ausführungsdatum liegt in der Vergangenheit oder mehr als ein Jahr voraus.");
  const belege = plan.flatMap((p) => p.beleg ?? []);
  if (belege.length > 0) await assertZieleGelten(tx, belege);
  const frueher = await ueberweisungenJeBeleg(
    belege.map((b) => b.documentId),
    tx,
  );
  const loehne = await ueberwieseneLoehne(
    plan.flatMap((p) => p.lohn?.payslipId ?? []),
    tx,
  );
  const steuern = await steuernUnterwegs(
    plan.flatMap((p) => steuerSchluessel(p.zeile) ?? []),
    tx,
  );
  const gesperrt = await gesperrteIbans(
    plan.map((p) => p.transaction.creditor.iban),
    tx,
  );
  for (const { zeile, transaction, lohn } of plan) {
    const stand = zeile.beleg ? Math.min(unterwegs(frueher.get(zeile.beleg.documentId) ?? []), zeile.beleg.offen) : 0;
    const steuer = steuern.get(steuerSchluessel(zeile) ?? "") ?? 0;
    if (stand !== (zeile.beleg?.unterwegs ?? 0) || steuer !== (zeile.steuerUnterwegs ?? 0) || (lohn && loehne.has(lohn.payslipId)))
      throw new ZahlungError(`${zeile.titel}: Dazu wurde gerade schon eine Überweisung erzeugt. Lade die Seite neu.`);
    const grund = gesperrt.get(transaction.creditor.iban);
    if (grund !== undefined) throw new ZahlungError(`${zeile.titel}: ${sperrText(grund)}`);
  }
}

/** Hält fest, wofür jede Überweisung ist, und nimmt die vorbereiteten aus der Liste */
export async function planSpeichern(tx: Tx, transferId: string, plan: readonly PlanPosition[]): Promise<void> {
  const belege = plan.flatMap((p) => p.beleg ?? []);
  const loehne = plan.flatMap((p) => p.lohn ?? []);
  if (belege.length > 0) await belegpositionenSpeichern(tx, transferId, belege);
  if (loehne.length > 0) await lohnpositionenSpeichern(tx, transferId, loehne);
  await tx.insert(postenTabelle).values(
    plan.map(({ zeile, transaction, ausfuehrung, lohn }) => ({
      transferId,
      endToEndId: transaction.endToEndId,
      art: zeile.art,
      ausfuehrung,
      betrag: transaction.amount,
      empfaenger: transaction.creditor.name,
      iban: transaction.creditor.iban,
      bic: transaction.creditor.bic ?? "",
      zweck: transaction.remittance,
      notiz: zeile.notiz,
      ueberweisungId: zeile.id,
      documentId: zeile.beleg?.documentId ?? null,
      payslipId: lohn?.payslipId ?? null,
      nachKontoId: zeile.nachKontoId,
      steuer: steuerSchluessel(zeile),
    })),
  );
  await alsErzeugtMerken(
    tx,
    plan.flatMap((p) => p.zeile.id ?? []),
  );
}
