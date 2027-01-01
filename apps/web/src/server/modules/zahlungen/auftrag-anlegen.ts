import type { Cents } from "@haben/core";
import type { FintsZahlungsart } from "@haben/import";
import { asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { zahlungsauftraege } from "../../db/openbuch/zahlungsauftraege.ts";
import { today } from "../../today.ts";
import { auftraggeber, ueberweisungsdatei, ueberweisungsdateiFesthalten, zahlungszugang } from "../bank/index.ts";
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

interface Vorhaben {
  actor: string;
  art: FintsZahlungsart;
  summe: Cents;
  /** Beim Senden: Nur, was davor angelegt ist, zählt mit */
  vor?: { id: string; createdAt: Date };
}

/**
 * Ob jemand anderes senden muss als die Person, die den Auftrag anlegt. Es zählt, was sie in 24 Stunden zusammen anlegt: Sonst
 * käme man mit mehreren kleinen Aufträgen unter der Grenze durch. Ein Dauerauftrag überweist immer wieder und braucht deshalb
 * bei jedem Betrag eine zweite Person; löschen darf ihn jeder allein.
 */
export async function zweitePersonNoetig({ actor, art, summe, vor }: Vorhaben, tx: Db | Tx): Promise<boolean> {
  const { zweitePersonAb } = await sendeneinstellung(tx);
  if (zweitePersonAb === null || art === "dauerauftrag_loeschen") return false;
  if (art === "dauerauftrag") return true;
  const bis = vor ? sql`a.created_at < ${vor.createdAt.toISOString()} and a.id <> ${vor.id}` : sql`true`;
  const ab = sql`${vor ? vor.createdAt.toISOString() : sql`now()`}::timestamptz - interval '24 hours'`;
  const [row] = await tx.execute<{ summe: string }>(sql`
    select coalesce(sum(a.summe), 0) as summe from openbuch_zahlungsauftraege a
     where a.created_by = ${actor} and a.art not in ('dauerauftrag', 'dauerauftrag_loeschen') and a.created_at > ${ab} and ${bis}
       and (select s.stand from openbuch_zahlungsauftrag_schritte s where s.auftrag_id = a.id order by s.nr desc limit 1)
           not in ('abgebrochen', 'abgelehnt', 'nicht_ausgefuehrt')`);
  return Number(row!.summe) + summe >= zweitePersonAb;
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
  const gemeinsam = { actor, klick: plan, bic: zugang.bic, schluessel, ohneAbgleich, kontoId: auswahl.bankAccountId, now };
  const neue = await Promise.all(
    tage.map(([datum, positionen]) => vorbereiten({ ...gemeinsam, art: auftragsart(positionen.length, datum, heute, echtzeit), datum, positionen })),
  );
  // In einer Transaktion: Scheitert ein Ausführungstag, gibt es auch die anderen nicht
  return withActor(actor, async (tx) => {
    await planPruefen(tx, plan, auswahl, now);
    const ids: string[] = [];
    for (const auftrag of neue) ids.push(await anlegen(tx, auftrag));
    return ids;
  });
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
  klick: PlanPosition[];
  bic: string | null;
  schluessel: string;
  ohneAbgleich: boolean;
  kontoId: string;
  now: Date;
}

/** Der Auftrag mit seiner Datei, noch nicht festgehalten */
async function vorbereiten(neu: Neu) {
  const { art, datum, positionen, bic, kontoId, now } = neu;
  const konto = await auftraggeber(kontoId, datum, now);
  const mitTermin = art === "termin" || art === "sammler_termin";
  const datei = ueberweisungsdatei(
    { ...konto, debtor: { ...konto.debtor, bic: bic ?? undefined } },
    positionen.map((p) => ({ ...p, transaction: { ...p.transaction, executionDate: mitTermin ? datum : OHNE_TERMIN } })),
    now,
    { batchBooking: positionen.length === 1 ? null : konto.sammelbuchung, instant: art === "echtzeit" || art === "sammler_echtzeit" },
  );
  return { ...neu, datei };
}

async function anlegen(tx: Tx, neu: Neu & { datei: ReturnType<typeof ueberweisungsdatei> }): Promise<string> {
  const { actor, art, datum, positionen, klick, schluessel, ohneAbgleich, kontoId, datei } = neu;
  const summe = positionen.reduce((s, p) => s + p.transaction.amount, 0);
  const transferId = await ueberweisungsdateiFesthalten(tx, datei);
  await planSpeichern(tx, actor, transferId, positionen, klick);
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
      ohneAbgleich: ohneAbgleich && positionen.length > 1,
      zweitePerson: await zweitePersonNoetig({ actor, art, summe }, tx),
      createdBy: actor,
    })
    .returning();
  await schrittSchreiben(tx, actor, auftrag!, { stand: "vorbereitet" });
  return auftrag!.id;
}
