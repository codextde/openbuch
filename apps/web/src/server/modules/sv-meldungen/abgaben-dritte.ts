import { type Bestandteil, type Cents, monatsname, PFAENDUNG_ARTEN, PFAENDUNG_LOHNART, VERSORGUNGSWERK_ABZUG, VORSORGE_LOHNART } from "@haben/core";
import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { pfaendungen } from "../../db/openbuch/lohn-vertraege.ts";
import { ladeLohndaten } from "../lohn/index.ts";

/*
 * Was ein festgeschriebener Monat an Dritte bringt: Beiträge zur Betriebsrente und zu Versorgungswerken, vermögenswirksame Leistungen
 * und gepfändeter Lohn, je Vertrag oder Pfändung ein Betrag (docs/lohn-betriebsrente.md, docs/lohn-pfaendung.md,
 * docs/lohn-besondere-gruppen.md). Den Betrag hält die Abrechnung fest, Empfänger und Bankverbindung kommen aus dem, was heute eingetragen ist.
 */

export interface ZahlungAnDritte {
  /** „dritte:<id>:2026-12“; beim Versorgungswerk die Person */
  gegenstand: string;
  /** Mitarbeiter, bei dem Vertrag oder Pfändung steht */
  person: string;
  empfaenger: string;
  wofuer: string;
  betrag: Cents;
  zahltag: string;
  iban: string;
  /** Der Anbieter bucht ab */
  lastschrift: boolean;
  verwendungszweck: string;
}

interface Empfaenger {
  empfaenger: string;
  iban: string;
  lastschrift: boolean;
  zweck: string;
  nummer: string;
}

const artVon = (b: Bestandteil): string =>
  b.lohnart === VORSORGE_LOHNART ? "Betriebsrente" : b.dritte?.id === VERSORGUNGSWERK_ABZUG ? "Versorgungswerk" : "Vermögenswirksame Leistungen";

export async function zahlungenAnDritte(year: number, month: number, heute: string): Promise<ZahlungAnDritte[]> {
  const p = schema.payslips;
  const abrechnungen = await db
    .select({ zahltag: p.zahltag, bestandteile: p.bestandteile, person: schema.employees })
    .from(p)
    .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, year), eq(p.month, month), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  const posten = abrechnungen.flatMap(({ bestandteile, ...a }) => bestandteile.flatMap((b) => (b.dritte ? [{ ...a, b, ...b.dritte }] : [])));
  if (posten.length === 0) return [];
  const lohndaten = await ladeLohndaten(db, [...new Set(posten.map((z) => z.person.id))]);
  const ids = posten.filter((z) => z.b.lohnart === PFAENDUNG_LOHNART).map((z) => z.id);
  const gepfaendet = ids.length === 0 ? [] : await db.select().from(pfaendungen).where(inArray(pfaendungen.id, ids));
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];

  function vertrag({ person, id, b }: (typeof posten)[number]): Empfaenger | undefined {
    const staende = [lohndaten.imMonat(person, jahr, monat), lohndaten.imMonat(person, year, month)];
    if (id === VERSORGUNGSWERK_ABZUG) {
      // Nach einem Wechsel geht der Beitrag alter Monate weiter an das frühere Versorgungswerk
      const werk = (staende.find((e) => e.versorgungswerk && b.bezeichnung.endsWith(e.versorgungswerk.name)) ?? staende[1])?.versorgungswerk;
      return werk ? { empfaenger: werk.name, iban: werk.iban, lastschrift: false, zweck: "", nummer: werk.mitgliedsnummer } : undefined;
    }
    for (const e of staende) {
      const v = e.vorsorge.find((x) => x.id === id) ?? e.vwl.find((x) => x.id === id);
      if (v) return { ...v, empfaenger: "anbieter" in v ? v.anbieter : v.institut, nummer: v.vertragsnummer };
    }
    return undefined;
  }

  return posten.map((z) => {
    const pfaendung = gepfaendet.find((x) => x.id === z.id);
    const ziel: Empfaenger | undefined = pfaendung
      ? { empfaenger: pfaendung.glaeubiger, iban: pfaendung.iban, lastschrift: false, zweck: pfaendung.zweck, nummer: pfaendung.aktenzeichen }
      : vertrag(z);
    const name = `${z.person.vorname} ${z.person.nachname}`;
    const zeit = `${String(month).padStart(2, "0")}/${year}`;
    return {
      gegenstand: `dritte:${z.id === VERSORGUNGSWERK_ABZUG ? z.person.id : z.id}:${year}-${String(month).padStart(2, "0")}`,
      person: z.person.id,
      empfaenger: ziel?.empfaenger ?? z.b.bezeichnung,
      wofuer: `${pfaendung ? PFAENDUNG_ARTEN[pfaendung.art] : artVon(z.b)} ${name}, ${monatsname(year, month)}`,
      betrag: z.betrag,
      zahltag: z.zahltag,
      iban: ziel?.iban ?? "",
      lastschrift: ziel?.lastschrift ?? false,
      verwendungszweck: (ziel?.zweck || `${ziel?.nummer ?? ""} ${name} ${zeit}`.trim()).slice(0, 140),
    };
  });
}
