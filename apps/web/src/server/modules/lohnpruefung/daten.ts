import {
  beitragsfreiNachAustritt,
  type DlsPerson,
  type EigeneLohnart,
  grossbuchstabenU,
  kalenderjahr,
  kalenderjahrZeitraum,
  lstaZeitraumAm,
  monatsgrenzen,
  type PruefAbrechnung,
} from "@haben/core";
import { and, asc, eq, gte, inArray, isNotNull, isNull, lte, or } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { elstamVorgaenge } from "../../db/openbuch/lohn-steuer.ts";
import { ladeLohnarten, ladeLohndaten, ladeVortraege, turnusDesJahres, zeitenMitU } from "../lohn/index.ts";
import { loadCompany } from "../stammdaten/index.ts";

/* Festgeschriebene Abrechnungen mit allem, was die Prüfer von Finanzamt und Rentenversicherung dazu sehen wollen (docs/lohn-pruefung.md) */

const p = schema.payslips;
const storno = schema.payslipCancellations;

/** Kalenderjahre der Abrechnungen, die das Jahr im Zeitraum, am Zahltag oder durch ein Storno berühren */
async function beruehrteJahre(jahr: number): Promise<number[]> {
  const { von, bis } = kalenderjahrZeitraum(jahr);
  const zeilen = await db
    .selectDistinct({ jahr: p.year })
    .from(p)
    .leftJoin(storno, eq(storno.payslipId, p.id))
    .where(and(isNotNull(p.lockedAt), or(eq(p.year, jahr), and(gte(p.zahltag, von), lte(p.zahltag, bis)), and(gte(storno.date, von), lte(storno.date, bis)))));
  return zeilen.map((z) => z.jahr);
}

type Elstam = { employeeId: string | null; datum: string };

/** Letzter Abruf bis zu einem Tag: der eigene oder eine spätere Abfrage der Änderungen für alle */
function letzterAbruf(vorgaenge: readonly Elstam[], employeeId: string, bis: string): string | null {
  const eigene = vorgaenge.filter((v) => v.employeeId === employeeId && v.datum <= bis);
  const erster = eigene[0];
  if (!erster) return null;
  return vorgaenge.filter((v) => (v.employeeId === null || v.employeeId === employeeId) && v.datum >= erster.datum && v.datum <= bis).at(-1)!.datum;
}

export interface Lohnpruefdaten {
  jahr: number;
  abrechnungen: PruefAbrechnung[];
  /** Großbuchstaben U des Jahres */
  unterbrechungen: { personalnummer: string; von: string }[];
  eigene: Map<string, EigeneLohnart>;
  hinweise: string[];
}

export async function lohnpruefdaten(jahr: number): Promise<Lohnpruefdaten> {
  const jahre = await beruehrteJahre(jahr);
  const zeilen =
    jahre.length === 0
      ? []
      : await db
          .select({ a: p, storno: storno.date, e: schema.employees })
          .from(p)
          .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
          .leftJoin(storno, eq(storno.payslipId, p.id))
          .where(and(isNotNull(p.lockedAt), inArray(p.year, jahre)))
          .orderBy(asc(p.year), asc(p.month), asc(p.lockedAt));
  const alle = await db.select().from(schema.employees);
  const ids = alle.map((e) => e.id);
  const zahljahre = [...new Set(zeilen.map((z) => kalenderjahr(z.a.zahltag)))];
  const [daten, elstam, lohnarten, vortraege, { bundesland }, turnus] = await Promise.all([
    ladeLohndaten(db, ids),
    db
      .select({ employeeId: elstamVorgaenge.employeeId, datum: elstamVorgaenge.datum })
      .from(elstamVorgaenge)
      .where(or(eq(elstamVorgaenge.art, "abruf"), and(eq(elstamVorgaenge.art, "monatsabfrage"), isNull(elstamVorgaenge.employeeId))))
      .orderBy(asc(elstamVorgaenge.datum)),
    ladeLohnarten(),
    ladeVortraege(db, ids, jahr),
    loadCompany(),
    Promise.all(zahljahre.map(async (j) => [j, (await turnusDesJahres(j)).turnus] as const)),
  ]);
  const turnusVon = new Map(turnus);

  /** Frühere Beschäftigungen derselben Person im Betrieb, die erste zuerst */
  const davor = (id: string, bekannt: readonly string[] = []): DlsPerson["beschaeftigungen"][number][] => {
    const vorherige = alle.find((e) => e.id === daten.angaben(id)?.vorherigeBeschaeftigungId);
    if (!vorherige || bekannt.includes(vorherige.id)) return [];
    return [...davor(vorherige.id, [...bekannt, id]), { eintritt: vorherige.eintritt, austritt: vorherige.austritt }];
  };

  const abrechnungen = zeilen.map(({ a, storno: storniert, e }): PruefAbrechnung => {
    const m = a.mitarbeiter;
    const angaben = daten.angaben(e.id);
    const { letzter } = monatsgrenzen(a.year, a.month);
    const arbeitszeit = daten.imMonat(e, a.year, a.month).arbeitszeit;
    return {
      employeeId: e.id,
      jahr: a.year,
      monat: a.month,
      zahltag: a.zahltag,
      festgeschrieben: a.lockedAt!.toISOString(),
      storniert,
      anmeldung: lstaZeitraumAm(a.zahltag, turnusVon.get(kalenderjahr(a.zahltag)) ?? "monatlich"),
      person: {
        personalnummer: String(m.personalnummer),
        steuerId: m.steuerId,
        vorname: m.vorname,
        nachname: m.nachname,
        geburtsname: angaben?.geburtsname ?? "",
        titel: angaben?.titel ?? "",
        strasse: m.strasse,
        plz: m.plz,
        ort: m.ort,
        geburtsdatum: m.geburtsdatum,
        iban: m.iban,
        beschaeftigungen: [...davor(e.id), { eintritt: m.lohn.eintritt, austritt: m.lohn.austritt }],
        wochenstunden: arbeitszeit.some((h) => h > 0) ? arbeitszeit.reduce((s, h) => s + h, 0) : null,
        elstamAbruf: letzterAbruf(elstam, e.id, letzter),
        svNummer: m.svNummer,
        personengruppe: m.personengruppe,
        beitragsgruppen: m.beitragsgruppen,
        taetigkeitsschluessel: m.taetigkeitsschluessel,
        krankenkasse: m.krankenkasse,
        krankenkasseBetriebsnummer: m.krankenkasseBetriebsnummer,
        staatsangehoerigkeit: angaben?.staatsangehoerigkeit ?? "",
      },
      stammdaten: m.lohn,
      bestandteile: a.bestandteile,
      sv: a.sv,
      steuerBrutto: a.steuerBrutto,
      svBrutto: beitragsfreiNachAustritt(m.lohn.austritt, a.year, a.month) ? 0 : a.svBrutto,
      pauschalBrutto: a.pauschalBrutto,
      lohnsteuer: a.lohnsteuer,
      soli: a.soli,
      kirchensteuer: a.kirchensteuer,
      pauschsteuer: a.pauschsteuer,
      netto: a.netto,
      auszahlung: a.auszahlung,
      steuertage: a.steuertage,
      svTage: a.svTage,
    };
  });

  const eigene = new Map(lohnarten.filter((l) => l.eigen).map((l) => [l.key, { name: l.name, basis: l.basis, grundlage: l.grundlage }]));
  const imJahr = [...new Map(zeilen.filter((z) => z.a.year === jahr).map((z) => [z.e.id, z.e])).values()];
  const extern = [...new Set(vortraege.filter((v) => v.art === "system").map((v) => alle.find((e) => e.id === v.employeeId)!))];
  const ohneGrund = [...new Set(abrechnungen.filter((a) => a.jahr === jahr).flatMap((a) => a.bestandteile.map((b) => b.lohnart ?? "")))]
    .flatMap((key) => eigene.get(key) ?? [])
    .filter((l) => l.basis === "frei" && !l.grundlage);
  return {
    jahr,
    abrechnungen,
    unterbrechungen: imJahr.flatMap((e) => {
      const stand = daten.imMonat(e, jahr, 12);
      return grossbuchstabenU(jahr, zeitenMitU(stand), stand.arbeitszeit, bundesland, e.austritt).map((u) => ({
        personalnummer: String(e.personalnummer),
        von: u.von,
      }));
    }),
    eigene,
    hinweise: [
      ...(extern.length > 0
        ? [
            `Für ${extern.map((e) => `${e.vorname} ${e.nachname}`).join(", ")} hat ein anderes Programm einen Teil des Jahres ${jahr} abgerechnet. Hol dir von dort dieselben Dateien, hier stehen nur die Monate aus OpenBuch.`,
          ]
        : []),
      ...ohneGrund.map((l) => `Bei der Lohnart „${l.name}“ fehlt, warum sie steuerfrei ist. Trag es unter Lohn › Lohnarten nach.`),
    ],
  };
}

/** Jahre mit festgeschriebenen Abrechnungen, das jüngste zuerst */
export async function lohnjahre(): Promise<number[]> {
  const zeilen = await db.selectDistinct({ jahr: p.year }).from(p).where(isNotNull(p.lockedAt));
  return zeilen.map((z) => z.jahr).sort((a, b) => b - a);
}
