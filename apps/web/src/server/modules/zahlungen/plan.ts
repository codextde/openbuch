import { addDays, type SepaTransaction, skontoOffer } from "@haben/core";
import { z } from "zod";
import { db, type Tx } from "../../db/index.ts";
import { ueberweisungPosten as postenTabelle } from "../../db/openbuch/zahlungen.ts";
import { today } from "../../today.ts";
import {
  abweichungen,
  assertZieleGelten,
  belegpositionenSpeichern,
  belegzahlungenPlanen,
  type GeplanteBelegzahlung,
  type GeplanteLohnzahlung,
  lohnpositionenSpeichern,
  lohnzahlungenPlanen,
  newId,
  type Zahlung,
} from "../bank/index.ts";
import { terminFuer, vorbereiteteZahlungen } from "./liste.ts";
import { nurEineErzeugung } from "./posten.ts";
import { alsErzeugtMerken } from "./vorbereiten.ts";
import { verschiedeneMerken, verschiedenVon } from "./verschieden.ts";
import { ZahlungError } from "./zahlung-error.ts";
import type { Auftragsinhalt, Auftragsposition, Zahlungszeile } from "./zeile.ts";

/* Aus der Auswahl unter „Vorbereitet“ werden Überweisungen, für die Datei wie für das Senden an die Bank */

export const auswahlSchema = z.object({
  bankAccountId: z.uuid(),
  executionDate: z.iso.date(),
  /** Jede Überweisung an ihrem eigenen Termin: Fälligkeit bzw. letzter Tag der Skontofrist */
  terminJeZahlung: z.boolean().default(false),
  /** Die Rückfragen zu den gewählten Zeilen sind bestätigt, etwa dass der offene Betrag schon unterwegs ist */
  trotzdem: z.boolean().default(false),
  items: z
    .array(
      z.object({
        key: z.string().min(1).max(200),
        skonto: z.boolean().default(false),
        /** IBAN und Betrag, wie sie die Person beim Auswählen sah; ist inzwischen etwas anders, geht nichts hinaus */
        iban: z.string().min(1).max(40),
        betrag: z.number().int().min(1),
      }),
    )
    .min(1, "Keine Überweisung ausgewählt")
    .max(500, "Höchstens 500 Überweisungen in einer Datei")
    .refine((items) => new Set(items.map((i) => i.key)).size === items.length, "Eine Überweisung ist doppelt ausgewählt"),
});

export type Auswahl = z.output<typeof auswahlSchema>;

export interface PlanPosition extends Zahlung {
  zeile: Zahlungszeile;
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

/**
 * Bestätigt ist beim Senden die Frage, die beim Anlegen dabeistand, oder eine nach derselben anderen Zahlung, wenn die inzwischen nur
 * noch in der Liste steht. Ging sie seitdem hinaus, ohne dass jemand von diesem Auftrag wusste, wäre es die zweite.
 */
function beantwortet(frage: string, { paare = [] }: Zahlungszeile, { hinweise, bestaetigt }: Pick<Auftragsposition, "hinweise" | "bestaetigt">): boolean {
  const gleiche = paare.filter((p) => p.frage === frage);
  return hinweise.includes(frage) || (gleiche.length > 0 && gleiche.every((p) => !p.bezahlt && bestaetigt.includes(p.mit)));
}

/** Warum die Zeile von diesem Konto nicht überwiesen werden kann; `im`: So steht sie schon in einem Auftrag */
function hindernis(zeile: Zahlungszeile, { bankAccountId, trotzdem }: Auswahl, im: Auftragsposition | undefined): string | null {
  if (zeile.problem) return zeile.problem;
  if (zeile.vonKonto && zeile.vonKonto.id !== bankAccountId) return `vorbereitet vom Konto ${zeile.vonKonto.name}, wähle es als Auftraggeberkonto`;
  return trotzdem ? null : (zeile.rueckfragen.find((frage) => !im || !beantwortet(frage, zeile, im)) ?? null);
}

/**
 * Die Überweisungen zur Auswahl, nach der Liste von jetzt. Anlegen, Erzeugen einer Datei und das Senden eines wartenden Auftrags
 * gehen alle hier durch: Mit `auftrag` gilt die Liste, als gäbe es ihn noch nicht.
 */
export async function planen(auswahl: Auswahl, now: Date, auftrag?: Auftragsinhalt): Promise<PlanPosition[]> {
  const heute = today(now);
  const zeilen = new Map((await vorbereiteteZahlungen(now, auftrag)).map((z) => [z.key, z]));
  const gewaehlt = auswahl.items.map((item) => ({ ...item, zeile: zeilen.get(item.key) }));
  const problems = gewaehlt.flatMap(({ key, zeile }) => {
    if (!zeile) return ["Eine gewählte Überweisung ist nicht mehr offen: inzwischen bezahlt, storniert oder anders erledigt."];
    const grund = hindernis(
      zeile,
      auswahl,
      auftrag?.posten.find((p) => p.key === key),
    );
    return grund ? [`${zeile.titel}: ${grund}.`.replace(/\.\.$/, ".")] : [];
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
              empfaenger: zeile.empfaenger,
              ausfuehrung,
            },
          ]
        : [],
    ),
    auswahl.executionDate,
  );
  const loehne = await lohnzahlungenPlanen(
    positionen.flatMap(({ zeile }) => (zeile.art === "lohn" ? [zeile.key.slice("lohn:".length)] : [])),
    db,
    auftrag?.transferId,
  );
  const plan = positionen.map(({ zeile, ausfuehrung }, i): PlanPosition => {
    const beleg = belege.find((b) => b.documentId === zeile.beleg?.documentId) ?? null;
    const lohn = loehne.find((l) => `lohn:${l.payslipId}` === zeile.key) ?? null;
    const eigene: SepaTransaction = {
      endToEndId: newId(),
      amount: zeile.betrag,
      creditor: { name: zeile.empfaenger, iban: zeile.iban ?? "", ...(zeile.bic ? { bic: zeile.bic } : {}) },
      remittance: zeile.zweck || (zeile.art === "eigen" ? "Umbuchung" : ""),
    };
    const transaction = { ...(beleg?.transaction ?? lohn?.transaction ?? eigene), executionDate: ausfuehrung };
    const { iban, betrag } = auswahl.items[i]!;
    return {
      ...{ zeile, ausfuehrung, transaction, name: zeile.titel, gesehen: { iban, betrag } },
      ...{ beleg: beleg && { ...beleg, transaction }, lohn: lohn && { ...lohn, transaction } },
    };
  });
  const anders = abweichungen(plan);
  if (anders.length > 0) throw new ZahlungError([...anders, ...(auftrag ? [] : ["Lade die Seite neu und prüfe sie."])].join(" "));
  return plan;
}

/** Das früheste Datum steht als Ausführungsdatum an der Datei */
export const fruehestes = (plan: readonly PlanPosition[]): string => plan.map((p) => p.ausfuehrung).sort()[0]!;

/**
 * Plant in der schreibenden Transaktion noch einmal: Was seit dem Planen anders ist, geht nicht hinaus. Immer nur eine Erzeugung
 * läuft zugleich, sonst überwiesen zwei Fenster denselben Beleg. Belege und Kontakte bleiben bis zum Ende gesperrt.
 */
export async function planPruefen(tx: Tx, plan: readonly PlanPosition[], auswahl: Auswahl, now: Date): Promise<void> {
  await nurEineErzeugung(tx);
  if (plan.some((p) => p.ausfuehrung < today(now) || p.ausfuehrung > addDays(today(now), 365)))
    throw new ZahlungError("Das Ausführungsdatum liegt in der Vergangenheit oder mehr als ein Jahr voraus.");
  const belege = plan.flatMap((p) => p.beleg ?? []);
  if (belege.length > 0) await assertZieleGelten(tx, belege);
  await planen(auswahl, now);
}

/**
 * Hält fest, wofür jede Überweisung ist und was die Person dazu bestätigt hat, und nimmt die vorbereiteten aus der Liste. `klick`:
 * alles, was mit demselben Klick hinausgeht, auch in anderen Aufträgen; nur was darin zusammen steht, gilt danach als verschieden.
 */
export async function planSpeichern(
  tx: Tx,
  actor: string,
  transferId: string,
  plan: readonly PlanPosition[],
  klick: readonly PlanPosition[] = plan,
): Promise<void> {
  const verschieden = await verschiedenVon(
    tx,
    plan.map((p) => p.zeile.key),
  );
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
      hinweise: zeile.hinweise.map((h) => h.text),
      bestaetigt: [...new Set([...(zeile.paare ?? []).map((x) => x.mit), ...(verschieden.get(zeile.key) ?? [])])],
      lohn: zeile.lohn && zeile.art === "frei",
    })),
  );
  const zusammen = new Set(klick.map((p) => p.zeile.key));
  await verschiedeneMerken(
    tx,
    actor,
    plan.flatMap(({ zeile }) => (zeile.paare ?? []).filter((x) => zusammen.has(x.mit)).map((x) => [zeile.key, x.mit] as const)),
  );
  await alsErzeugtMerken(
    tx,
    plan.flatMap((p) => p.zeile.id ?? []),
  );
}
