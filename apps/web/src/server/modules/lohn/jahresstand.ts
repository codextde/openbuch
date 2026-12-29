import { type Bestandteil, type Jahresstand, kalenderjahr, monatsname, type Vorjahresstand } from "@haben/core";
import { and, asc, eq, gte, isNotNull, isNull, lt } from "drizzle-orm";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { lohnVortraege } from "../../db/openbuch/lohnbezuege.ts";
import type { LohnVermerk } from "../../db/schema.ts";
import { LohnError } from "./employees.ts";
import { type Employee, ladeLohndaten } from "./lohndaten.ts";

/*
 * Stand des Jahres vor einem Monat. Steuer (§ 39b Abs. 3 EStG) und Beiträge (§ 23a SGB IV) auf Einmaliges hängen an allen
 * Monaten davor: aus den festgeschriebenen Abrechnungen oder als Vortrag aus dem bisherigen Programm.
 */

/** Laufendes Entgelt im Brutto einer Abrechnung, ohne Einmalzahlungen */
export const laufendesEntgelt = (p: { bestandteile: Bestandteil[] }): number =>
  p.bestandteile.filter((b) => b.laufend && b.gesamtbrutto).reduce((s, b) => s + b.betrag, 0);

/** Grundlohn einer Abrechnung ohne die Bezüge daneben */
export const grundlohnVon = (p: { bestandteile: Bestandteil[] }): number =>
  p.bestandteile.filter((b) => b.laufend && b.lohnart === undefined).reduce((s, b) => s + b.betrag, 0);

/** Einmaliges im Brutto einer Abrechnung, zusammengefasst; null ohne */
export function einmaligesVon(p: { bestandteile: Bestandteil[] }): { bezeichnung: string; betrag: number } | null {
  const einmalig = p.bestandteile.filter((b) => !b.laufend && b.gesamtbrutto);
  if (einmalig.length === 0) return null;
  return { bezeichnung: einmalig.map((b) => b.bezeichnung).join(", "), betrag: einmalig.reduce((s, b) => s + b.betrag, 0) };
}

const aufzaehlung = (year: number, monate: number[]) => monate.map((m) => monatsname(year, m)).join(", ");

/** Festgeschriebene, nicht stornierte Abrechnungen des Jahres vor dem Monat */
function abrechnungenVor(q: Db | Tx, employeeId: string, year: number, month: number) {
  const p = schema.payslips;
  return q
    .select({ month: p.month, mitarbeiter: p.mitarbeiter, bestandteile: p.bestandteile, steuerBrutto: p.steuerBrutto, sv: p.sv, svTage: p.svTage })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), eq(p.year, year), lt(p.month, month), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.month));
}
type Abrechnung = Awaited<ReturnType<typeof abrechnungenVor>>[number];

const vortraegeVon = (q: Db | Tx, employeeId: string, abJahr: number) =>
  q
    .select()
    .from(lohnVortraege)
    .where(and(eq(lohnVortraege.employeeId, employeeId), gte(lohnVortraege.jahr, abJahr)));
type Vortrag = Awaited<ReturnType<typeof vortraegeVon>>[number];

const summe = <T>(liste: readonly T[], f: (x: T) => number) => liste.reduce((s, x) => s + f(x), 0);

/** Beitragspflichtiges Entgelt der Abrechnungen; was nach der Märzklausel zum Vorjahr zählt, steht getrennt */
function beitragspflichtig(abrechnungen: readonly Abrechnung[]) {
  const klausel = abrechnungen.flatMap((a) => (a.sv.einmalig?.vorjahr ? [a.sv.einmalig] : []));
  const insVorjahr = { kv: summe(klausel, (x) => x.kvPv), pv: summe(klausel, (x) => x.kvPv), rvAv: summe(klausel, (x) => x.rvAv) };
  const alles = {
    kv: summe(abrechnungen, (a) => a.sv.bemessung.kvPv),
    pv: summe(abrechnungen, (a) => a.sv.bemessung.pv ?? a.sv.bemessung.kvPv),
    rvAv: summe(abrechnungen, (a) => a.sv.bemessung.rvAv),
  };
  return { imJahr: { kv: alles.kv - insVorjahr.kv, pv: alles.pv - insVorjahr.pv, rvAv: alles.rvAv - insVorjahr.rvAv }, insVorjahr };
}

/** Monate, die weder abgerechnet noch vorgetragen sind und nicht ruhen */
function fehlendeMonate(e: Employee, year: number, bis: number, abrechnungen: readonly Abrechnung[], vortrag: Vortrag | undefined, vermerk: Vermerk) {
  const erster = kalenderjahr(e.eintritt) === year ? Number(e.eintritt.slice(5, 7)) : 1;
  const letzter = e.austritt !== null && kalenderjahr(e.austritt) === year ? Math.min(bis, Number(e.austritt.slice(5, 7))) : bis;
  const monate = Array.from({ length: Math.max(letzter - erster + 1, 0) }, (_, i) => erster + i);
  return monate.filter((m) => m > (vortrag?.bisMonat ?? 0) && !abrechnungen.some((a) => a.month === m) && vermerk(year, m)?.grund !== "ruhend");
}

type Vermerk = (jahr: number, monat: number) => LohnVermerk | null;

const beitraegeAus = (v: Vortrag | undefined) => ({ kv: v?.werte.svKv ?? 0, pv: v?.werte.svPv ?? v?.werte.svKv ?? 0, rvAv: v?.werte.svRvAv ?? 0 });

/** Stand des Vorjahres für die Märzklausel; undefined, wenn er nicht vollständig ist */
async function vorjahresstand(
  q: Db | Tx,
  e: Employee,
  jahr: number,
  schonZugeordnet: { kv: number; pv: number; rvAv: number },
  vortrag: Vortrag | undefined,
  vermerk: Vermerk,
): Promise<Vorjahresstand | undefined> {
  if (e.art !== "beschaeftigt" || kalenderjahr(e.eintritt) > jahr) return undefined;
  const abrechnungen = await abrechnungenVor(q, e.id, jahr, 13);
  if ((abrechnungen.length === 0 && !vortrag) || fehlendeMonate(e, jahr, 12, abrechnungen, vortrag, vermerk).length > 0) return undefined;
  const letzte = abrechnungen.at(-1)?.mitarbeiter.lohn;
  const { imJahr } = beitragspflichtig(abrechnungen);
  const davor = beitraegeAus(vortrag);
  return {
    svTage: summe(abrechnungen, (a) => a.svTage) + (vortrag?.werte.svTage ?? 0),
    beitragspflichtig: {
      kv: imJahr.kv + davor.kv + schonZugeordnet.kv,
      pv: imJahr.pv + davor.pv + schonZugeordnet.pv,
      rvAv: imJahr.rvAv + davor.rvAv + schonZugeordnet.rvAv,
    },
    zusatzbeitrag: letzte?.kv.art === "gesetzlich" ? letzte.kv.zusatzbeitrag : (vortrag?.werte.zusatzbeitrag ?? e.zusatzbeitrag),
    pflege: letzte?.pflege ?? { kinderlosenzuschlag: e.kinderlosenzuschlag, kinderUnter25: e.kinderUnter25 },
  };
}

/** Stand vor dem Monat für `lohnabrechnung`; ein LohnError, wenn dafür etwas fehlt */
export async function jahresstandVor(
  q: Db | Tx,
  e: Employee,
  year: number,
  month: number,
  vermerk: Vermerk,
): Promise<{ jahresstand: Jahresstand; vorarbeitgeber?: number; vorjahr?: Vorjahresstand }> {
  const [abrechnungen, vortraege] = [await abrechnungenVor(q, e.id, year, month), await vortraegeVon(q, e.id, year - 1)];
  const vortrag = vortraege.find((v) => v.jahr === year && v.art === "system");
  if (vortrag && e.art === "beschaeftigt" && [vortrag.werte.svTage, vortrag.werte.svKv, vortrag.werte.svRvAv].includes(undefined)) {
    throw new LohnError(
      "Für die Einmalzahlung fehlen im Vortrag aus dem bisherigen Programm die Sozialversicherungstage oder das beitragspflichtige Entgelt. Ergänze sie auf der Seite der Person unter „Vorträge“.",
    );
  }
  const fehlend = fehlendeMonate(e, year, month - 1, abrechnungen, vortrag, vermerk);
  if (fehlend.length > 0) {
    throw new LohnError(
      `Für die Einmalzahlung fehlen festgeschriebene Abrechnungen: ${aufzaehlung(year, fehlend)}. Von ihnen hängen Steuer und Beiträge ab. Wurden sie anderswo gerechnet, trag die Werte auf der Seite der Person unter „Vorträge“ ein.`,
    );
  }
  if (abrechnungen.some((a) => a.mitarbeiter.lohn.art !== e.art)) {
    throw new LohnError("Im selben Jahr hat die Beschäftigungsart gewechselt. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  const imJahrEingetreten = kalenderjahr(e.eintritt) === year;
  if (imJahrEingetreten && (await ladeLohndaten(q, [e.id])).angaben(e.id)?.vorherigeBeschaeftigungId) {
    throw new LohnError("Nach einem Wiedereintritt im selben Jahr zählt die frühere Beschäftigung mit. Eine Einmalzahlung rechnet OpenBuch dann nicht.");
  }
  const vorarbeitgeber = vortraege.find((v) => v.jahr === year && v.art === "vorarbeitgeber")?.werte.arbeitslohn;
  if (vorarbeitgeber === undefined && e.art !== "minijob" && imJahrEingetreten && Number(e.eintritt.slice(5, 7)) > 1) {
    throw new LohnError(
      `Der Eintritt war erst im ${monatsname(year, Number(e.eintritt.slice(5, 7)))}. Trag den Arbeitslohn früherer Arbeitgeber aus der Lohnsteuerbescheinigung ${year} ein, 0 ohne früheren Arbeitgeber.`,
    );
  }
  const { imJahr, insVorjahr } = beitragspflichtig(abrechnungen);
  const davor = beitraegeAus(vortrag);
  const vorjahr =
    month <= 3
      ? await vorjahresstand(
          q,
          e,
          year - 1,
          insVorjahr,
          vortraege.find((v) => v.jahr === year - 1 && v.art === "system"),
          vermerk,
        )
      : undefined;
  const vorgetrageneMonate = vortrag?.bisMonat ?? 0;
  return {
    ...(vorarbeitgeber === undefined ? {} : { vorarbeitgeber }),
    ...(vorjahr ? { vorjahr } : {}),
    jahresstand: {
      svTage: summe(abrechnungen, (a) => a.svTage) + (vortrag?.werte.svTage ?? 0),
      arbeitslohn: summe(abrechnungen, (a) => a.steuerBrutto) + (vortrag?.werte.arbeitslohn ?? 0),
      // Für vorgetragene Monate gilt der Freibetrag von heute; einen anderen kennt OpenBuch nicht
      freibetrag: summe(abrechnungen, (a) => a.mitarbeiter.lohn.freibetrag ?? 0) + vorgetrageneMonate * e.freibetrag,
      hinzurechnung: summe(abrechnungen, (a) => a.mitarbeiter.lohn.hinzurechnung ?? 0) + vorgetrageneMonate * e.hinzurechnung,
      beitragspflichtig: { kv: imJahr.kv + davor.kv, pv: imJahr.pv + davor.pv, rvAv: imJahr.rvAv + davor.rvAv },
      einmalig: summe(abrechnungen, (a) => einmaligesVon(a)?.betrag ?? 0) + (vortrag?.werte.einmalig ?? 0),
    },
  };
}
