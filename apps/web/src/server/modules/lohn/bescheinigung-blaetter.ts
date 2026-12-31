import {
  type Abschnitt,
  ABWESENHEITSARTEN,
  type AnlassArt,
  arbeitsbescheinigung,
  type BescheinigungBetrieb,
  eauAbschnitte,
  eauStand,
  formatEuro,
  fortzahlungBis,
  fruehereKrankheiten,
  gemeinsameAbschnitte,
  kalenderjahr,
  rvGrenze,
  monateFuerArbeitsbescheinigung,
  monatsname,
  type SvPerson,
  VERDIENST_ANLASS,
  type VerdienstAnlass,
  verdienstbescheinigung,
  type VerdienstMonat,
  vorerkrankungAbschnitte,
  zeitenBis,
  zeitenOhneLohn,
} from "@haben/core";
import { blattPdf, companyFilename, namePart } from "@haben/dokumente";
import { and, asc, desc, eq, isNotNull, isNull } from "drizzle-orm";
import { type Db, db, schema, type Tx } from "../../db/index.ts";
import { abwesenheiten } from "../../db/openbuch/abwesenheiten.ts";
import { svAnlaesse } from "../../db/openbuch/sv-meldungen.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type AbwesenheitZeile, fortzahlungVon, ladeAbwesenheiten } from "./abwesenheit-daten.ts";
import { stundenImMonat } from "./arbeitsstunden.ts";
import { payslipMitarbeiter } from "./employees.ts";
import { einmaligesVon } from "./jahresstand.ts";
import { krankmeldungenVon } from "./krankmeldung.ts";
import { ladeFeiertage, loadLohnbetrieb } from "./lohnbetrieb.ts";
import { type EmployeeRow, ladeLohndaten } from "./lohndaten.ts";

/*
 * Werte für Bescheinigungen, die man im SV-Meldeportal ausfüllt: Abfrage der Krankmeldung und der Vorerkrankungen,
 * Verdienst für Krankengeld und Mutterschaftsgeld, Arbeitsbescheinigung beim Austritt. Die Monate kommen aus den
 * festgeschriebenen Abrechnungen.
 */

async function verdienstMonate(q: Db | Tx, e: EmployeeRow): Promise<VerdienstMonat[]> {
  const p = schema.payslips;
  const zeilen = await q
    .select({
      jahr: p.year,
      monat: p.month,
      brutto: p.brutto,
      netto: p.netto,
      sv: p.sv,
      svTage: p.svTage,
      bestandteile: p.bestandteile,
      mitarbeiter: p.mitarbeiter,
    })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, e.id), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(desc(p.year), desc(p.month));
  const [daten, feiertage] = [await ladeLohndaten(q, [e.id]), await ladeFeiertage(q)];
  return zeilen.map((z) => {
    const einmalig = einmaligesVon(z)?.betrag ?? 0;
    return {
      jahr: z.jahr,
      monat: z.monat,
      laufend: z.brutto - einmalig,
      einmalig,
      beitragspflichtig: z.sv.bemessung.rvAv - (z.sv.einmalig?.rvAv ?? 0) - (z.sv.fiktiv?.rv ?? 0),
      netto: z.netto,
      stunden: stundenImMonat({ jahr: z.jahr, monat: z.monat, bestandteile: z.bestandteile, e: daten.imMonat(e, z.jahr, z.monat) }, feiertage),
      svTage: z.svTage,
      steuerklasse: z.mitarbeiter.lohn.steuerklasse,
      ...(z.sv.kurzarbeit
        ? { kurzarbeit: { ohneAusfall: Math.min(z.sv.kurzarbeit.soll, rvGrenze(z.jahr, z.svTage) ?? Number.POSITIVE_INFINITY), fiktiv: z.sv.fiktiv?.rv ?? 0 } }
        : {}),
    };
  });
}

export async function bescheinigungBetrieb(): Promise<BescheinigungBetrieb> {
  const { betriebsnummer, ansprechpartner, telefon } = await loadLohnbetrieb();
  return { ...(await loadCompany()), betriebsnummer, ansprechpartner, telefon };
}

async function grundlage(e: EmployeeRow, tag: string) {
  const [betrieb, daten] = [await loadLohnbetrieb(), await ladeLohndaten(db, [e.id])];
  const stand = daten.imMonat(e, kalenderjahr(tag), Number(tag.slice(5, 7)));
  const angaben = daten.angaben(e.id);
  const person: SvPerson = { ...payslipMitarbeiter(stand), ...(angaben ? { angaben } : {}) };
  return {
    person,
    stand,
    betrieb: await bescheinigungBetrieb(),
    attestAbTag: betrieb.attestAbTag,
    wochenstunden: stand.arbeitszeit.reduce((s, n) => s + n, 0),
  };
}

const imMonat = (m: VerdienstMonat) => `${m.jahr}-${String(m.monat).padStart(2, "0")}`;
const alsAnlass = (art: AbwesenheitZeile["art"]): VerdienstAnlass | null =>
  art === "krank" || art === "krank_ohne_lohn" ? "krank" : art === "kind_krank" || art === "mutterschutz" ? art : null;

/** Eine Krankheit oder Schutzfrist mit allem, was die Krankenkasse dazu wissen will; null, wenn es sie nicht gibt */
export async function krankheitSeite(id: string, heute: string) {
  const [zeile] = await db
    .select({ e: schema.employees })
    .from(abwesenheiten)
    .innerJoin(schema.employees, eq(schema.employees.id, abwesenheiten.employeeId))
    .where(eq(abwesenheiten.id, id));
  if (!zeile) return null;
  const { e } = zeile;
  const alle = (await ladeAbwesenheiten(db, [e.id])).get(e.id)!;
  const a = alle.find((x) => x.id === id)!;
  const anlass = alsAnlass(a.art);
  if (!anlass) return null;
  const { person, stand, betrieb, attestAbTag, wochenstunden } = await grundlage(e, a.von);
  const antworten = await krankmeldungenVon(id);
  const eau = eauStand(a, antworten, attestAbTag, heute);
  const fortzahlung = fortzahlungVon(alle, e)
    .map((f) => fortzahlungBis(f, e.austritt))
    .find((f) => f.id === id);
  const frueher = a.art === "krank" ? fruehereKrankheiten(a, alle, heute) : [];
  const monate = (await verdienstMonate(db, e)).filter((m) => (anlass === "kind_krank" ? imMonat(m) <= a.von.slice(0, 7) : imMonat(m) < a.von.slice(0, 7)));
  return {
    heute,
    person: {
      id: e.id,
      name: `${e.vorname} ${e.nachname}`,
      minijob: e.art === "minijob",
      ggf: e.art === "ggf",
      privat: stand.krankenversicherung === "privat",
    },
    abwesenheit: a,
    fortzahlung: fortzahlung ?? null,
    antworten,
    eau,
    frueher,
    anlass,
    titel: VERDIENST_ANLASS[anlass].titel,
    formular: VERDIENST_ANLASS[anlass].formular,
    monate: monate.length,
    gemeinsam: gemeinsameAbschnitte(person, betrieb),
    blaetter: {
      krankmeldung: eauAbschnitte(eau.stand === "da" && eau.offenAb ? eau.offenAb : a.von),
      vorerkrankungen: vorerkrankungAbschnitte(a, frueher, fortzahlung),
      verdienst: verdienstbescheinigung({
        anlass,
        person,
        von: a.von,
        bis: a.bis,
        lohnBis: fortzahlung?.lohnBis ?? null,
        wochenstunden,
        stundenlohn: stand.stundenlohn,
        monate,
      }),
    },
  };
}
export type KrankheitBlatt = keyof NonNullable<Awaited<ReturnType<typeof krankheitSeite>>>["blaetter"];

const TITEL: Record<Exclude<KrankheitBlatt, "verdienst">, string> = {
  krankmeldung: "Abfrage der Krankmeldung",
  vorerkrankungen: "Abfrage der Vorerkrankungen",
};
const HINWEIS = "Werte zum Eintragen im SV-Meldeportal. OpenBuch hat nichts übermittelt.";

export async function werteblatt(titel: string, name: string, abschnitte: Abschnitt[], heute: string) {
  const company = await loadCompany();
  const pdf = await blattPdf({
    titel,
    firma: company,
    einleitung: HINWEIS,
    angaben: [],
    abschnitte: abschnitte.map((a) => ({
      titel: a.titel,
      punkte: [],
      felder: a.felder.map((f) => ({ name: f.name, wert: f.wert || (f.hinweis ?? "") })),
    })),
    stand: heute,
  });
  return { pdf, titel, filename: companyFilename(`${namePart(titel)}-${namePart(name)}`, company.name, "pdf") };
}

export async function krankheitPdf(id: string, art: KrankheitBlatt, heute: string) {
  const s = await krankheitSeite(id, heute);
  if (!s || (art !== "verdienst" && s.anlass !== "krank")) return null;
  return {
    ...(await werteblatt(art === "verdienst" ? s.titel : TITEL[art], s.person.name, [...s.gemeinsam, ...s.blaetter[art]], heute)),
    employeeId: s.person.id,
  };
}

const ANLASS_OHNE_LOHN: Partial<Record<AnlassArt, string>> = {
  leistung: "Krankengeld oder andere Leistung",
  elternzeit: "Elternzeit",
  dienst: "Wehrdienst oder Dienstpflicht",
  unbezahlt: "Unbezahlt frei",
};

/** Zeiten ohne Lohn bis zum Austritt: aus den Abwesenheiten und aus Anlässen, die jemand direkt im SV-Meldeportal eingetragen hat */
async function zeitenOhneLohnBis(e: EmployeeRow) {
  const eigene = (await ladeAbwesenheiten(db, [e.id])).get(e.id)!;
  const fortzahlung = fortzahlungVon(eigene, e);
  const ausAbwesenheiten = eigene.flatMap((a) =>
    zeitenOhneLohn(
      a,
      fortzahlung.find((f) => f.id === a.id),
      e.art !== "ggf",
    ).map(({ von, bis }) => ({ grund: ABWESENHEITSARTEN[a.art].label as string, von, bis })),
  );
  const anlaesse = await db
    .select()
    .from(svAnlaesse)
    .where(and(eq(svAnlaesse.employeeId, e.id), isNull(svAnlaesse.abwesenheitId)))
    .orderBy(asc(svAnlaesse.von));
  const vonHand = anlaesse.flatMap(({ art, von, bis, angaben }) => {
    const grund = ANLASS_OHNE_LOHN[art];
    return grund && !angaben.arbeitet ? [{ grund, von, bis }] : [];
  });
  return zeitenBis([...ausAbwesenheiten, ...vonHand], e.austritt).toSorted((a, b) => a.von.localeCompare(b.von));
}

/** Arbeitsbescheinigung (§ 312 SGB III); `abschnitte` null, solange der Austritt fehlt */
export async function arbeitsbescheinigungSeite(id: string, heute: string) {
  const [e] = await db.select().from(schema.employees).where(eq(schema.employees.id, id));
  if (!e) return null;
  const person = { id, name: `${e.vorname} ${e.nachname}`, austritt: e.austritt };
  if (!e.austritt) return { heute, person, abschnitte: null, monate: [] };
  const [g, zeilen] = [await grundlage(e, e.austritt), await verdienstMonate(db, e)];
  const abschnitte = arbeitsbescheinigung({
    person: g.person,
    betrieb: g.betrieb,
    ende: e.austritt,
    wochenstunden: g.wochenstunden,
    ohneLohn: await zeitenOhneLohnBis(e),
    urlaubsabgeltung: await urlaubsabgeltung(id),
  });
  return { heute, person, abschnitte, monate: monateFuerArbeitsbescheinigung(zeilen).map((m) => ({ ...m, name: monatsname(m.jahr, m.monat) })) };
}

async function urlaubsabgeltung(id: string): Promise<number> {
  const p = schema.payslips;
  const zeilen = await db
    .select({ bestandteile: p.bestandteile })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, id), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)));
  return zeilen.flatMap((z) => z.bestandteile.filter((b) => b.lohnart === "urlaubsabgeltung")).reduce((s, b) => s + b.betrag, 0);
}

export async function arbeitsbescheinigungPdf(id: string, heute: string) {
  const s = await arbeitsbescheinigungSeite(id, heute);
  if (!s?.abschnitte) return null;
  const monate: Abschnitt = {
    titel: "Lohn je Monat, der letzte zuerst",
    felder: s.monate.map((m) => ({
      name: m.name,
      wert: `${formatEuro(m.beitragspflichtig)}${m.kurzarbeit ? ` gezahlt, ohne Kurzarbeit ${formatEuro(m.kurzarbeit.ohneAusfall)}` : ""}${m.einmalig > 0 ? `, dazu einmalig ${formatEuro(m.einmalig)}` : ""}, ${m.svTage} Tage, Steuerklasse ${m.steuerklasse}`,
    })),
  };
  return werteblatt("Arbeitsbescheinigung", s.person.name, [...s.abschnitte, monate], heute);
}
