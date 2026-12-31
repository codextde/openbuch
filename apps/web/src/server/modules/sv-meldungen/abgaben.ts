import {
  bankarbeitstagVor,
  type Cents,
  datumText,
  formatEuro,
  kalenderjahr,
  lstaKey,
  type LstaZeitraum,
  lstaZeitraumAm,
  monatsname,
  type SepaTransaction,
} from "@haben/core";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, schema, type Tx } from "../../db/index.ts";
import { sepaAbgaben } from "../../db/openbuch/lohn-zahlungen.ts";
import { auftraggeber, BankError, ibanProblem, newId, schreibeUeberweisungsdatei } from "../bank/index.ts";
import { type LstaOverview, listKassen, loadLohnbetrieb, lohnsteuerFirma, lstaOverview, turnusDesJahres } from "../lohn/index.ts";
import { type ZahlungAnDritte, zahlungenAnDritte } from "./abgaben-dritte.ts";
import { type ListenDaten, listenDaten, nachweiseMitSchaetzung } from "./liste.ts";

/*
 * Beiträge und Lohnsteuer eines Monats zum Überweisen (docs/lohn-buchung.md): je Beitragsnachweis, je Lohnsteuer-Anmeldung und je
 * Zahlung an Dritte (abgaben-dritte.ts) ein Betrag mit Fälligkeit, Bankverbindung und Verwendungszweck, dazu die SEPA-Datei. Gebucht wird dabei nichts, das macht
 * der Bankabgleich.
 */

export interface Abgabe {
  /** Beitragsnachweis („beitragsnachweis:2026-12:15027365“), Anmeldung („lsta:2026-12“) oder Zahlung an Dritte („dritte:<id>:2026-12“) */
  gegenstand: string;
  art: "beitrag" | "lohnsteuer" | "dritte";
  /** Bei Zahlungen an Dritte: Mitarbeiter, bei dem die Bankverbindung steht */
  person?: string;
  empfaenger: string;
  wofuer: string;
  /** Laut Meldung: was zuletzt abgegeben ist, sonst was gerade in der Liste steht */
  betrag: Cents;
  /** Was die nächste Datei überweist: der Betrag ohne das, was schon in Dateien steht; steht alles darin, wieder der ganze */
  offen: Cents;
  /** Der ganze Betrag steht schon in einer Datei */
  vorbereitet: boolean;
  /** Nichts zu zahlen: negativer Betrag oder nach einer Korrektur schon zu viel überwiesen */
  guthaben: boolean;
  faellig: string;
  /** Spätester Tag, an dem eine Überweisung noch pünktlich ankommt */
  ausfuehrenBis: string;
  iban: string;
  /** Der Empfänger bucht den Betrag ab */
  lastschrift: boolean;
  verwendungszweck: string;
  /** Warum sich der Betrag nicht überweisen lässt */
  problem: string | null;
  hinweise: string[];
  ueberweisungen: { transferId: string; createdAt: Date; executionDate: string; amount: Cents }[];
}

type Rohabgabe = Omit<Abgabe, "offen" | "vorbereitet" | "guthaben" | "ueberweisungen" | "ausfuehrenBis" | "problem"> & {
  problem?: string | null;
  wo: string;
  /** Bei Zahlungen an Dritte ohne nicht ausgeführte Überweisungen; sonst zählt jede Datei */
  bezahlt?: Cents;
};

const summe = (betraege: readonly number[]): Cents => betraege.reduce((s, b) => s + b, 0);

async function beitraege(d: ListenDaten, year: number, month: number): Promise<Rohabgabe[]> {
  const kassen = new Map((await listKassen()).map((k) => [k.betriebsnummer, k]));
  const monat = `${String(month).padStart(2, "0")}/${year}`;
  return (await nachweiseMitSchaetzung(d, year, month)).map((b) => {
    const { betriebsnummer, name } = b.einzugsstelle;
    const kasse = kassen.get(betriebsnummer);
    const abgegeben = d.abgegeben.get(b.gegenstand);
    const betrag = abgegeben ? summe(Object.values(abgegeben)) : b.summe;
    const faellig = b.termine.faelligkeit;
    return {
      gegenstand: b.gegenstand,
      art: "beitrag",
      empfaenger: kasse?.name || name || betriebsnummer || "Krankenkasse fehlt",
      wofuer: `Beiträge ${monatsname(year, month)}`,
      betrag,
      faellig,
      iban: kasse?.iban ?? "",
      lastschrift: kasse?.zahlungsart === "lastschrift" && kasse.mandatAm !== null && kasse.mandatAm <= faellig,
      verwendungszweck: `Betriebsnummer ${d.betrieb.betriebsnummer} Beitrag ${monat}`,
      wo: "unter Personal › Krankenkassen",
      problem: d.betrieb.betriebsnummer ? null : "Deine Betriebsnummer fehlt: unter Einstellungen › Lohn eintragen",
      hinweise: abgegeben
        ? [`Betrag laut abgegebenem Beitragsnachweis${betrag === b.summe ? "" : "; der Unterschied zur Abrechnung geht in den nächsten Monat"}.`]
        : [
            "Der Beitragsnachweis ist noch nicht als abgegeben vermerkt.",
            ...(b.geschaetzt || b.hinweise.length > 0 ? ["Es stehen noch nicht alle Abrechnungen fest, der Betrag kann sich ändern."] : []),
          ],
    };
  });
}

/** Anmeldungszeiträume, in die die Zahltage der Abrechnungen des Monats fallen */
async function anmeldungen(year: number, month: number): Promise<LstaZeitraum[]> {
  const p = schema.payslips;
  const zahltage = await db
    .selectDistinct({ zahltag: p.zahltag })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, year), eq(p.month, month), isNull(schema.payslipCancellations.id)));
  const zeitraeume = await Promise.all(zahltage.map(async ({ zahltag }) => lstaZeitraumAm(zahltag, (await turnusDesJahres(kalenderjahr(zahltag))).turnus)));
  return [...new Map(zeitraeume.map((zeitraum) => [lstaKey(zeitraum), zeitraum])).values()].sort((a, b) => lstaKey(a).localeCompare(lstaKey(b)));
}

function lohnsteuer(
  o: LstaOverview,
  firma: { finanzamt: string; steuernummer: string },
  betrieb: { finanzamtIban: string; finanzamtLastschrift: boolean },
): Rohabgabe[] {
  const betrag = (o.kennzahlen ?? o.gemeldet)?.kz83 ?? null;
  const fehler = o.issues.find((i) => i.tone === "error");
  if (betrag === 0 || (betrag === null && o.abrechnungen.length === 0)) return [];
  return [
    {
      gegenstand: `lsta:${o.key}`,
      art: "lohnsteuer",
      empfaenger: firma.finanzamt || "Finanzamt",
      wofuer: `Lohnsteuer ${o.label}`,
      betrag: betrag ?? 0,
      faellig: o.frist,
      iban: betrieb.finanzamtIban,
      lastschrift: betrieb.finanzamtLastschrift,
      verwendungszweck: `Steuernummer ${firma.steuernummer} Lohnsteuer ${o.label}`,
      wo: "unter Einstellungen › Lohn",
      problem:
        betrag === null
          ? (fehler?.text ?? "Der Betrag lässt sich nicht rechnen: siehe Lohnsteuer-Anmeldung")
          : firma.steuernummer
            ? null
            : "Deine Steuernummer fehlt in den Firmendaten",
      hinweise: [
        ...(o.sent
          ? o.abweichend
            ? ["Seit dem Senden geändert: Die Anmeldung braucht eine Berichtigung."]
            : []
          : ["Die Lohnsteuer-Anmeldung ist noch nicht gesendet."]),
        ...(o.abgelaufen ? [] : ["Der Anmeldungszeitraum läuft noch, der Betrag kann sich ändern."]),
      ],
    },
  ];
}

function anDritte({ zahltag, pfaendung, ...z }: ZahlungAnDritte): Rohabgabe {
  const zurueck = pfaendung
    ? "Auf die Forderung ist es angerechnet. Zahlt der Gläubiger es zurück, erhöhst du die Forderung um diesen Betrag."
    : "Fordere es zurück, oder verrechne es mit dem Empfänger.";
  const hinweise =
    z.bezahlt > z.betrag
      ? [
          `Überwiesen sind ${formatEuro(z.bezahlt)}, nach der gültigen Abrechnung sind es ${formatEuro(z.betrag)}. ${zurueck} Hat die Bank eine Überweisung nicht ausgeführt, vermerke das unter Überweisungen.`,
        ]
      : [];
  return { ...z, ...{ art: "dritte", faellig: zahltag, wo: "bei der Person", hinweise } };
}

async function dateien(gegenstaende: string[]) {
  if (gegenstaende.length === 0) return [];
  const t = schema.sepaTransfers;
  return db
    .select({ gegenstand: sepaAbgaben.gegenstand, amount: sepaAbgaben.amount, transferId: t.id, createdAt: t.createdAt, executionDate: t.executionDate })
    .from(sepaAbgaben)
    .innerJoin(t, eq(t.id, sepaAbgaben.transferId))
    .where(inArray(sepaAbgaben.gegenstand, gegenstaende))
    .orderBy(desc(t.createdAt));
}

/** Beiträge, Lohnsteuer und Zahlungen an Dritte zu den Abrechnungen eines Monats, nach Fälligkeit */
export async function lohnAbgaben(year: number, month: number, heute: string): Promise<Abgabe[]> {
  const [d, firma, betrieb, zeitraeume] = await Promise.all([listenDaten(), lohnsteuerFirma(), loadLohnbetrieb(), anmeldungen(year, month)]);
  const steuern = await Promise.all(zeitraeume.map((zeitraum) => lstaOverview(zeitraum, heute)));
  const dritte = (await zahlungenAnDritte(year, month, heute)).map(anDritte);
  const roh = [...(await beitraege(d, year, month)), ...steuern.flatMap((o) => lohnsteuer(o, firma, betrieb)), ...dritte].filter(
    (a) => a.betrag !== 0 || a.problem || (a.bezahlt ?? 0) > 0,
  );
  const frueher = await dateien(roh.map((a) => a.gegenstand));
  return roh
    .map(({ wo, bezahlt, ...a }) => {
      const ueberweisungen = frueher.filter((f) => f.gegenstand === a.gegenstand).map(({ gegenstand: _, ...f }) => f);
      const schon = bezahlt ?? summe(ueberweisungen.map((u) => u.amount));
      const zuViel = bezahlt === undefined ? 0 : Math.max(bezahlt - a.betrag, 0);
      const vorbereitet = a.betrag > 0 && schon >= a.betrag;
      const guthaben = a.betrag < 0 || zuViel > 0;
      return {
        ...a,
        offen: vorbereitet && zuViel === 0 ? a.betrag : a.betrag - schon,
        vorbereitet,
        guthaben,
        ausfuehrenBis: bankarbeitstagVor(a.faellig),
        problem: guthaben ? "Guthaben: Hier ist nichts zu zahlen" : a.lastschrift ? null : (a.problem ?? ibanProblem(a.iban, wo)),
        ueberweisungen,
      };
    })
    .sort((a, b) => a.faellig.localeCompare(b.faellig) || a.empfaenger.localeCompare(b.empfaenger, "de"));
}

export const abgabenTransferSchema = z.object({
  bankAccountId: z.uuid(),
  executionDate: z.iso.date(),
  year: z.number().int().min(2000).max(2100),
  month: z.number().int().min(1).max(12),
  /** Mit IBAN und Betrag, wie sie die Person beim Auswählen sah */
  abgaben: z
    .array(z.object({ gegenstand: z.string().min(1).max(100), iban: z.string().max(40), betrag: z.int() }))
    .min(1, "Nichts ausgewählt")
    .max(100)
    .refine((liste) => new Set(liste.map((a) => a.gegenstand)).size === liste.length, "Ein Betrag ist doppelt ausgewählt"),
  /** Dass einer dieser Beträge schon ganz in einer Datei steht, stand beim Auswählen dabei */
  trotzdem: z.boolean().optional(),
});

/** Erzeugt die pain.001-Datei für die gewählten Beträge und hält sie fest; `vorher` prüft in der schreibenden Transaktion */
export async function createAbgabenTransfer(
  actor: string,
  input: z.input<typeof abgabenTransferSchema>,
  heute: string,
  now = new Date(),
  vorher?: (tx: Tx, geplant: readonly { transaction: SepaTransaction }[]) => Promise<void>,
) {
  const { bankAccountId, executionDate, year, month, abgaben: gesehen } = abgabenTransferSchema.parse(input);
  const auftrag = await auftraggeber(bankAccountId, executionDate, now);
  const abgaben = new Map((await lohnAbgaben(year, month, heute)).map((a) => [a.gegenstand, a]));
  const gewaehlt = gesehen.map((g) => abgaben.get(g.gegenstand) ?? null);
  const probleme = gewaehlt.flatMap((a) => {
    if (!a) return ["Ein gewählter Betrag steht nicht mehr in der Liste."];
    if (a.lastschrift) return [`${a.empfaenger} bucht per Lastschrift ab.`];
    return a.problem ? [`${a.empfaenger}: ${a.problem}.`] : [];
  });
  if (probleme.length > 0) throw new BankError(probleme.join(" "));

  const positionen = gewaehlt
    .filter((a) => a !== null)
    .map((a, i) => ({
      gegenstand: a.gegenstand,
      name: a.empfaenger,
      gesehen: gesehen[i]!,
      transaction: { endToEndId: newId(), amount: a.offen, creditor: { name: a.empfaenger, iban: a.iban }, remittance: a.verwendungszweck },
    }));
  const datei = await schreibeUeberweisungsdatei(
    actor,
    auftrag,
    positionen,
    now,
    (tx, transferId) =>
      tx.insert(sepaAbgaben).values(
        positionen.map(({ gegenstand, transaction: t }) => ({
          transferId,
          gegenstand,
          endToEndId: t.endToEndId,
          amount: t.amount,
          creditorName: t.creditor.name,
          creditorIban: t.creditor.iban,
          remittance: t.remittance,
        })),
      ),
    vorher && ((tx) => vorher(tx, positionen)),
  );
  return { ...datei, summe: summe(positionen.map((p) => p.transaction.amount)) };
}

/** „Datei vom 28.12.2026“ für die Zahlungsliste */
export const dateiText = (u: { executionDate: string } | undefined) => (u ? `Überweisung zum ${datumText(u.executionDate)}` : null);
