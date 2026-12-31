import { type Bestandteil, type Cents, monatsname, PFAENDUNG_ARTEN, PFAENDUNG_LOHNART, VERSORGUNGSWERK_ABZUG, VORSORGE_LOHNART } from "@haben/core";
import { and, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { pfaendungen } from "../../db/openbuch/lohn-vertraege.ts";
import { sepaAbgaben } from "../../db/openbuch/lohn-zahlungen.ts";
import { anDritteBezahlt, gegenstandDritter, ladeLohndaten } from "../lohn/index.ts";

/*
 * Was ein festgeschriebener Monat an Dritte bringt: Beiträge zur Betriebsrente und zu Versorgungswerken, vermögenswirksame Leistungen
 * und gepfändeter Lohn, je Vertrag oder Pfändung ein Betrag (docs/lohn-betriebsrente.md, docs/lohn-pfaendung.md,
 * docs/lohn-besondere-gruppen.md). Den Betrag hält die Abrechnung fest, Empfänger und Bankverbindung kommen aus dem, was heute eingetragen ist.
 * Hat eine Korrektur den Betrag gesenkt oder gestrichen, bleibt stehen, was zu viel überwiesen ist.
 */

export interface ZahlungAnDritte {
  /** „dritte:<id>:2026-12“; beim Versorgungswerk die Person */
  gegenstand: string;
  /** Mitarbeiter, bei dem Vertrag oder Pfändung steht */
  person: string;
  empfaenger: string;
  wofuer: string;
  /** Laut gültiger Abrechnung; 0, wenn sie nichts mehr dafür einbehält */
  betrag: Cents;
  /** Schon überwiesen, ohne was die Bank nicht ausgeführt hat oder was zurückkam */
  bezahlt: Cents;
  pfaendung: boolean;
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
    .select({ zahltag: p.zahltag, bestandteile: p.bestandteile, person: schema.employees, storno: schema.payslipCancellations.id })
    .from(p)
    .innerJoin(schema.employees, eq(schema.employees.id, p.employeeId))
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.year, year), eq(p.month, month), isNotNull(p.lockedAt)))
    .orderBy(desc(p.lockedAt));
  const alle = abrechnungen.flatMap(({ bestandteile, storno, ...a }) =>
    bestandteile.flatMap((b) => {
      if (!b.dritte) return [];
      return [{ ...a, b, storno: storno !== null, ...b.dritte, gegenstand: gegenstandDritter(b.dritte.id, a.person.id, year, month) }];
    }),
  );
  if (alle.length === 0) return [];
  const bezahlt = await anDritteBezahlt(db, [`dritte:%:${year}-${String(month).padStart(2, "0")}`]);
  const gueltig = alle.filter((z) => !z.storno);
  // Nur noch in einer stornierten Abrechnung, aber schon überwiesen: Es bleibt als Guthaben stehen
  const entfallen = alle.filter(
    (z, i) =>
      z.storno &&
      (bezahlt.get(z.gegenstand) ?? 0) > 0 &&
      !gueltig.some((g) => g.gegenstand === z.gegenstand) &&
      alle.findIndex((x) => x.gegenstand === z.gegenstand) === i,
  );
  const posten = [...gueltig, ...entfallen.map((z) => ({ ...z, betrag: 0 }))];
  if (posten.length === 0) return [];
  const lohndaten = await ladeLohndaten(db, [...new Set(posten.map((z) => z.person.id))]);
  const ids = posten.filter((z) => z.b.lohnart === PFAENDUNG_LOHNART).map((z) => z.id);
  const gepfaendet = ids.length === 0 ? [] : await db.select().from(pfaendungen).where(inArray(pfaendungen.id, ids));
  const [jahr, monat] = heute.split("-").map(Number) as [number, number];
  const { gegenstand, creditorName, creditorIban } = sepaAbgaben;
  const ueberwiesenAn =
    entfallen.length === 0
      ? []
      : await db
          .select({ gegenstand, empfaenger: creditorName, iban: creditorIban })
          .from(sepaAbgaben)
          .where(
            inArray(
              gegenstand,
              entfallen.map((z) => z.gegenstand),
            ),
          );

  /** Steht der Vertrag nicht mehr bei der Person, nennt die Überweisung, wer das Geld hat */
  function ausUeberweisung(z: (typeof posten)[number]): Empfaenger | undefined {
    const an = ueberwiesenAn.find((u) => u.gegenstand === z.gegenstand);
    return an && { empfaenger: an.empfaenger, iban: an.iban, lastschrift: false, zweck: "", nummer: "" };
  }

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
      : (vertrag(z) ?? ausUeberweisung(z));
    const name = `${z.person.vorname} ${z.person.nachname}`;
    const zeit = `${String(month).padStart(2, "0")}/${year}`;
    return {
      gegenstand: z.gegenstand,
      person: z.person.id,
      empfaenger: ziel?.empfaenger ?? z.b.bezeichnung,
      wofuer: `${pfaendung ? PFAENDUNG_ARTEN[pfaendung.art] : artVon(z.b)} ${name}, ${monatsname(year, month)}`,
      betrag: z.betrag,
      bezahlt: bezahlt.get(z.gegenstand) ?? 0,
      pfaendung: z.b.lohnart === PFAENDUNG_LOHNART,
      zahltag: z.zahltag,
      iban: ziel?.iban ?? "",
      lastschrift: ziel?.lastschrift ?? false,
      verwendungszweck: (ziel?.zweck || `${ziel?.nummer ?? ""} ${name} ${zeit}`.trim()).slice(0, 140),
    };
  });
}
