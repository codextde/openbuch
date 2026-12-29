import type { Cents } from "@haben/core";
import type { FintsZahlungsart } from "@haben/import";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type Tx } from "../../db/index.ts";
import { zahlungsauftraege } from "../../db/openbuch/zahlungsauftraege.ts";
import { today } from "../../today.ts";
import { auftraggeber, schreibeUeberweisungsdatei, zahlungszugang } from "../bank/index.ts";
import { schrittSchreiben } from "./auftrag-stand.ts";
import { auswahlSchema, planen, type PlanPosition, planPruefen, planSpeichern } from "./plan.ts";
import { sendeneinstellung } from "./senden-einstellung.ts";
import { ZahlungError } from "./zahlung-error.ts";

/* Aus der Auswahl unter „Vorbereitet“ werden Aufträge an die Bank, je Ausführungstag einer. Gesendet wird hier noch nichts */

export const auftragSchema = auswahlSchema.extend({
  /** Kennung des Formulars: ein zweiter Klick legt nichts doppelt an */
  schluessel: z.uuid(),
  echtzeit: z.boolean().default(false),
  ohneAbgleich: z.boolean().default(false),
});

const ART_NAMEN: Record<FintsZahlungsart, string> = {
  ueberweisung: "einzelne Überweisungen",
  termin: "Überweisungen mit Termin",
  echtzeit: "Echtzeitüberweisungen",
  sammler: "Sammelüberweisungen",
  sammler_termin: "Sammelüberweisungen mit Termin",
  sammler_echtzeit: "Sammelüberweisungen in Echtzeit",
  dauerauftrag: "Daueraufträge",
  dauerauftrag_loeschen: "Löschen von Daueraufträgen",
};

/** Was die Bank für das Konto nicht annimmt, sagt OpenBuch vor dem Anlegen */
export function artPruefen(arten: readonly string[], art: FintsZahlungsart, bankName: string): void {
  if (!arten.includes(art)) throw new ZahlungError(`${bankName} nimmt für dieses Konto über FinTS nicht an: ${ART_NAMEN[art]}.`);
}

/** Aufträge ohne Termin tragen in der pain.001 immer dieses Datum (FinTS 3.0 Messages, C.10.2.1) */
const OHNE_TERMIN = "1999-01-01";

function auftragsart(anzahl: number, datum: string, heute: string, echtzeit: boolean): FintsZahlungsart {
  if (echtzeit) return anzahl > 1 ? "sammler_echtzeit" : "echtzeit";
  if (datum > heute) return anzahl > 1 ? "sammler_termin" : "termin";
  return anzahl > 1 ? "sammler" : "ueberweisung";
}

/** Ab der eingestellten Summe sendet jemand anderes als die Person, die den Auftrag angelegt hat */
export async function zweitePersonNoetig(summe: Cents, tx: Tx): Promise<boolean> {
  const { zweitePersonAb } = await sendeneinstellung(tx);
  return zweitePersonAb !== null && summe >= zweitePersonAb;
}

export async function sendenErlaubt(): Promise<void> {
  if (!(await sendeneinstellung()).aktiv)
    throw new ZahlungError("Das Senden an die Bank ist ausgeschaltet. Der Inhaber schaltet es unter Überweisungen › Einstellungen ein.");
}

/** Legt je Ausführungstag einen Auftrag an und gibt ihre Kennungen zurück; ab hier gelten die Überweisungen als unterwegs */
export async function auftraegeAnlegen(actor: string, eingabe: z.output<typeof auftragSchema>, now = new Date()): Promise<string[]> {
  await sendenErlaubt();
  const vorhanden = await schonAngelegt(actor, eingabe.schluessel);
  if (vorhanden.length > 0) return vorhanden;
  try {
    return await neueAuftraege(actor, eingabe, now);
  } catch (error) {
    // Ein zweiter Klick war schneller: Seine Aufträge enthalten dieselben Überweisungen
    const inzwischen = await schonAngelegt(actor, eingabe.schluessel);
    if (inzwischen.length > 0) return inzwischen;
    throw error;
  }
}

async function neueAuftraege(actor: string, eingabe: z.output<typeof auftragSchema>, now: Date): Promise<string[]> {
  const heute = today(now);
  const { schluessel, echtzeit, ohneAbgleich } = eingabe;
  const auswahl = echtzeit ? { ...eingabe, executionDate: heute, terminJeZahlung: false } : eingabe;
  const plan = await planen(auswahl, now);
  const zugang = await zahlungszugang(actor, auswahl.bankAccountId);
  const tage = [...new Set(plan.map((p) => p.ausfuehrung))].sort().map((tag) => [tag, plan.filter((p) => p.ausfuehrung === tag)] as const);
  for (const [datum, positionen] of tage) artPruefen(zugang.arten, auftragsart(positionen.length, datum, heute, echtzeit), zugang.bankName);
  const ids: string[] = [];
  for (const [datum, positionen] of tage) {
    const art = auftragsart(positionen.length, datum, heute, echtzeit);
    ids.push(await anlegen({ actor, art, datum, positionen, bic: zugang.bic, schluessel, ohneAbgleich, kontoId: auswahl.bankAccountId, now }));
  }
  return ids;
}

/** Hat derselbe Klick die Aufträge schon angelegt, gelten die vorhandenen */
export async function schonAngelegt(actor: string, schluessel: string): Promise<string[]> {
  const a = zahlungsauftraege;
  const vorhanden = await db.select({ id: a.id, von: a.createdBy }).from(a).where(eq(a.schluessel, schluessel)).orderBy(asc(a.ausfuehrung));
  if (vorhanden.some((v) => v.von !== actor)) throw new ZahlungError("Diesen Auftrag hat jemand anderes angelegt.");
  return vorhanden.map((v) => v.id);
}

interface Neu {
  actor: string;
  art: FintsZahlungsart;
  datum: string;
  positionen: PlanPosition[];
  bic: string | null;
  schluessel: string;
  ohneAbgleich: boolean;
  kontoId: string;
  now: Date;
}

async function anlegen({ actor, art, datum, positionen, bic, schluessel, ohneAbgleich, kontoId, now }: Neu): Promise<string> {
  const konto = await auftraggeber(kontoId, datum, now);
  const mitTermin = art === "termin" || art === "sammler_termin";
  const einzeln = positionen.length === 1;
  const summe = positionen.reduce((s, p) => s + p.transaction.amount, 0);
  // let: Die Kennung entsteht in der Transaktion, die auch die Datei schreibt
  let id = "";
  await schreibeUeberweisungsdatei(
    actor,
    { ...konto, debtor: { ...konto.debtor, bic: bic ?? undefined } },
    positionen.map((p) => ({ ...p.transaction, executionDate: mitTermin ? datum : OHNE_TERMIN })),
    now,
    async (tx, transferId) => {
      await planSpeichern(tx, transferId, positionen);
      const zweitePerson = await zweitePersonNoetig(summe, tx);
      const [auftrag] = await tx
        .insert(zahlungsauftraege)
        .values({
          transferId,
          bankAccountId: kontoId,
          schluessel,
          art,
          summe,
          anzahl: positionen.length,
          ausfuehrung: datum,
          // Bei einer einzelnen Überweisung gibt es keinen Verzicht (FinTS VOP, C.10.7.2)
          ohneAbgleich: ohneAbgleich && !einzeln,
          zweitePerson,
          createdBy: actor,
        })
        .returning();
      await schrittSchreiben(tx, actor, auftrag!, { stand: "vorbereitet" });
      id = auftrag!.id;
    },
    (tx) => planPruefen(tx, positionen, now),
    { batchBooking: einzeln ? null : konto.sammelbuchung, instant: art === "echtzeit" || art === "sammler_echtzeit" },
  );
  return id;
}
