import {
  arbeitstageImZeitraum,
  eingetrageneStunden,
  isGmbhOderUg,
  kalenderjahr,
  type KurzfristigeZeit,
  type KurzfristigMonat,
  type LohnStammdaten,
  type LohnVorsorge,
  type LohnVwl,
  monatsgrenzen,
  pauschalBesteuert,
  type Rechtsform,
  versicherungFehler,
} from "@haben/core";
import { and, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { z } from "zod";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { type Employee, ladeLohndaten } from "./lohndaten.ts";

/* Was die Rechnung bei besonderen Beschäftigungen, mit Dienstwagen, Fahrrad und Verträgen aus den Stammdaten braucht (docs/lohn-minijob.md) */

type Sonderfall = Pick<
  LohnStammdaten,
  | "minijob"
  | "kurzfristig"
  | "pauschal"
  | "pauschsteuerSelbst"
  | "mehrfach"
  | "ausland"
  | "uebergangsbereich"
  | "freibetragJahr"
  | "hinzurechnungJahr"
  | "dienstwagen"
  | "fahrraeder"
  | "vorsorge"
  | "vwl"
  | "versicherung"
  | "versorgungswerk"
  | "aktivrenteBestaetigt"
>;

/** Regeln zu Beschäftigung und pauschaler Lohnsteuer für `employeeSchema` */
export function sonderfallRegeln(e: Pick<Employee, "art" | "gruppe" | "pauschal" | "rente" | "versorgungswerk">, ctx: z.RefinementCtx): void {
  const kurzfristig = e.gruppe === "kurzfristig";
  const falsch = (message: string) => ctx.addIssue({ code: "custom", message, path: ["pauschal"] });
  if (kurzfristig && (e.art !== "minijob" || e.pauschal === 20)) falsch("Eine kurzfristige Beschäftigung lässt sich nur mit 25 % pauschal versteuern");
  if (!kurzfristig && e.pauschal === 25) falsch("Mit 25 % pauschal geht nur eine kurzfristige Beschäftigung");
  if (!kurzfristig && e.gruppe !== "" && e.art !== "beschaeftigt")
    ctx.addIssue({ code: "custom", message: "Diese besondere Beschäftigung ist sozialversicherungspflichtig", path: ["gruppe"] });
  const fehler = versicherungFehler(e);
  if (fehler) ctx.addIssue({ code: "custom", message: fehler.meldung, path: [fehler.feld] });
}

/**
 * Wie die Buchung (lohnBuchung in @haben/core): im Einzelunternehmen ist der Lohn des Inhabers eine Entnahme. Ein Bestand aus der Zeit
 * vor der Rechtsform bleibt änderbar, etwa für den Austritt; das Formular bietet seine Art weiter an.
 */
export function geschaeftsfuehrungFehler(
  neu: Pick<Employee, "art" | "gruppe">,
  vorher: Pick<Employee, "art" | "gruppe"> | null,
  rechtsform: Rechtsform,
): string | null {
  const [ggf, ohneAnteil] = [neu.art === "ggf", neu.gruppe === "geschaeftsfuehrung"];
  if (isGmbhOderUg(rechtsform) || !(ggf || ohneAnteil) || (ggf ? vorher?.art === "ggf" : vorher?.gruppe === "geschaeftsfuehrung")) return null;
  return ggf
    ? "Einen Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG; im Einzelunternehmen ist der Lohn des Inhabers eine Entnahme."
    : "Eine Geschäftsführung ohne Beteiligung gibt es nur in GmbH und UG. Wähle „Sozialversicherungspflichtig beschäftigt“.";
}

/** Der Lohn wird nach den Steuermerkmalen besteuert, nicht pauschal */
export const nachElstam = (e: Employee): boolean => !pauschalBesteuert({ ...sonderfallStammdaten(e), art: e.art });

/** Bankverbindung und Vertragsnummer gehören zur Zahlung (sv-meldungen/abgaben-dritte.ts), nicht zur Rechnung */
const ohneZahlung = <T extends LohnVorsorge | LohnVwl>({ vertragsnummer: _, lastschrift: __, iban: ___, zweck: ____, ...v }: T) => v;

/** Nur was gebraucht wird: Ein gewöhnlicher Stand bleibt, wie ihn frühere Abrechnungen festhalten */
export function sonderfallStammdaten(e: Employee): Sonderfall {
  const kurzfristig = e.art === "minijob" && e.gruppe === "kurzfristig";
  // Im Minijob heißt „nur der Betrieb zahlt“ pauschal wie nach einer Befreiung (Schlüssel 5)
  const rvBefreit = e.rvBefreit || e.versicherung?.rv === "arbeitgeber";
  const v = e.art === "beschaeftigt" ? e.versicherung : undefined;
  return {
    ...(e.dienstwagen ? { dienstwagen: e.dienstwagen } : {}),
    ...(e.fahrraeder.length > 0 ? { fahrraeder: e.fahrraeder } : {}),
    ...(e.vorsorge.length > 0 ? { vorsorge: e.vorsorge.map(ohneZahlung) } : {}),
    ...(e.vwl.length > 0 ? { vwl: e.vwl.map(ohneZahlung) } : {}),
    minijob: kurzfristig ? { rvBefreit: false, pauschsteuer: false } : { rvBefreit, pauschsteuer: e.pauschsteuer },
    ...(kurzfristig ? { kurzfristig: e.kurzfristig } : {}),
    ...(e.pauschal === 0 ? {} : { pauschal: e.pauschal }),
    ...(e.pauschsteuerSelbst ? { pauschsteuerSelbst: true } : {}),
    ...(e.mehrfach ? { mehrfach: e.mehrfach } : {}),
    ...(v ? { versicherung: v } : {}),
    ...(v?.rv === "befreit" && e.versorgungswerk ? { versorgungswerk: { name: e.versorgungswerk.name, firmenzahler: e.versorgungswerk.firmenzahler } } : {}),
    ...(v?.av === "arbeitgeber" && e.aktivrenteBestaetigt ? { aktivrenteBestaetigt: true } : {}),
    ...(e.ausland ? { ausland: e.ausland } : {}),
    ...(e.uebergangsbereich ? {} : { uebergangsbereich: false }),
    ...(e.freibetragJahr ? { freibetragJahr: e.freibetragJahr } : {}),
    ...(e.hinzurechnungJahr ? { hinzurechnungJahr: e.hinzurechnungJahr } : {}),
  };
}

/** Kurzfristige Beschäftigungen des Jahres vor dieser: bei anderen Arbeitgebern laut Stammdaten und frühere hier im Betrieb */
export async function fruehereKurzfristige(q: Db | Tx, e: Employee): Promise<KurzfristigeZeit[]> {
  const t = schema.employees;
  const person = (await ladeLohndaten(q, [e.id])).angaben(e.id);
  const extern = (person?.weitere ?? []).flatMap((w) =>
    w.art === "kurzfristig" && w.bis !== null && w.von <= e.eintritt ? [{ von: w.von, bis: w.bis, arbeitstage: w.arbeitstage }] : [],
  );
  const gleiche = [
    ...(person?.vorherigeBeschaeftigungId ? [inArray(t.id, [person.vorherigeBeschaeftigungId])] : []),
    ...(e.steuerId ? [eq(t.steuerId, e.steuerId)] : []),
  ];
  if (gleiche.length === 0) return extern;
  const andere = await q
    .select()
    .from(t)
    .where(and(ne(t.id, e.id), or(...gleiche)));
  const daten = await ladeLohndaten(
    q,
    andere.map((a) => a.id),
  );
  const neujahr = monatsgrenzen(kalenderjahr(e.eintritt), 1).erster;
  const hier = andere.flatMap((a): KurzfristigeZeit[] => {
    if (a.austritt === null || a.eintritt >= e.eintritt || a.austritt < neujahr) return [];
    const stand = daten.imMonat(a, kalenderjahr(a.austritt), Number(a.austritt.slice(5, 7)));
    if (stand.gruppe !== "kurzfristig") return [];
    // Von einer Beschäftigung über den Jahreswechsel zählt nur der Teil im neuen Jahr (Geringfügigkeits-Richtlinien 2026, B 2.3.2)
    const von = [a.eintritt, neujahr].sort()[1]!;
    const arbeitstage = stand.arbeitszeit.length > 0 ? arbeitstageImZeitraum(von, a.austritt, stand.arbeitszeit) : null;
    return [{ von, bis: a.austritt, arbeitstage }];
  });
  return [...extern, ...hier];
}

/** Lohn und eingetragene Stunden der abgerechneten Monate einer Person, für die Grenzen der 25 % */
export async function abgerechneteMonate(q: Db | Tx, employeeId: string): Promise<KurzfristigMonat[]> {
  const p = schema.payslips;
  const zeilen = await q
    .select({ jahr: p.year, monat: p.month, steuerBrutto: p.steuerBrutto, pauschalBrutto: p.pauschalBrutto, bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNull(schema.payslipCancellations.id)));
  return zeilen.map(({ jahr, monat, steuerBrutto, pauschalBrutto, bestandteile }) => ({
    ...{ jahr, monat, lohn: steuerBrutto + pauschalBrutto },
    ...eingetrageneStunden(bestandteile),
  }));
}
