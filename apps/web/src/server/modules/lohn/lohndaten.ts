import { isDeepStrictEqual } from "node:util";
import {
  BESCHAEFTIGUNGSGRUPPEN,
  type Beschaeftigungsgruppe,
  type Fehlzeit,
  germanDay,
  gruppeVon,
  inCents,
  type Mehrfach,
  methodenwechsel,
  pflegemerkmale,
  type Pflegemerkmale,
  type Versicherung,
  versicherungImMonat,
  WEITERE_ARTEN,
  type WeitereBeschaeftigung,
} from "@haben/core";
import { and, asc, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { z } from "zod";
import { schema, type Db, type Tx } from "../../db/index.ts";
import type { PayslipMitarbeiter } from "../../db/schema.ts";
import { LOHN_SPALTEN, type LohnWerte, type LohnZusatz, mitarbeiterAngaben, mitarbeiterVersionen, type PersonAngaben } from "../../db/openbuch/lohn.ts";
import { fahrraederSchema } from "./fahrzeug-schema.ts";
import { ladeFehlzeiten, schutzfristenMitZuschuss } from "./fehlzeiten.ts";
import { UserError } from "../../errors.ts";
import { ladeKassen } from "./krankenkassen.ts";
import { mehrfachVon, rvBefreitImMonat } from "./mehrfach.ts";
import { renteFelder } from "./rente-schema.ts";
import { vorsorgeSchema, vwlSchema } from "./vertrag-schema.ts";

/*
 * Lohndaten mit Beginn: Gehalt, Steuer- und Versicherungsmerkmale gelten ab einem Monat (`openbuch_mitarbeiter_versionen`),
 * damit ein alter Monat mit seinen Daten gerechnet wird und eine Änderung sich im Voraus eintragen lässt. Die Zeile in
 * `employees` zeigt den Stand des laufenden Monats; ohne Fassungen gilt sie für alle Monate.
 */

export type EmployeeRow = typeof schema.employees.$inferSelect;
/** Mitarbeiter mit den Lohndaten eines Monats */
export type Employee = EmployeeRow &
  LohnZusatz & {
    /** Elterneigenschaft weder erfasst noch aus Zahl und Haken in `employees` zu erkennen */
    kinderUngeklaert?: boolean;
    /** Weitere Beschäftigungen im Monat und was sie bedeuten; fehlt ohne solche */
    mehrfach?: Mehrfach;
    /** Versicherung im Monat, wenn sie vom Üblichen abweicht */
    versicherung?: Versicherung;
    /** Zeiten ohne Lohn aus den Anlässen im SV-Meldeportal */
    fehlzeiten?: readonly Fehlzeit[];
    /** Erste Tage der Schutzfristen mit Zuschuss zum Mutterschaftsgeld; für sie steht kein Großbuchstabe U (R 41.2 Satz 3 LStR) */
    mitZuschuss?: readonly string[];
  };

const cents = (label: string) =>
  inCents(
    z
      .number({ error: `${label} fehlt` })
      .int(`${label} in Cent`)
      .min(0, `${label} darf nicht negativ sein`)
      .max(10_000_000_00),
  );
const text = (laenge: number) => z.string().trim().max(laenge).default("");
const isoDate = z.iso.date("Datum im Format JJJJ-MM-TT");

/** Felder von `LohnZusatz` mit Vorgabe: ohne Angabe rechnet die Abrechnung wie vor diesen Feldern */
export const lohnZusatzFelder = {
  kvFreiwillig: z.boolean().default(false),
  pkvBeitragKv: cents("Beitrag zur privaten Krankenversicherung").default(0),
  pkvBeitragPv: cents("Beitrag zur privaten Pflegeversicherung").default(0),
  freibetrag: cents("Freibetrag").default(0),
  hinzurechnung: cents("Hinzurechnungsbetrag").default(0),
  freibetragJahr: cents("Freibetrag im Jahr").default(0),
  hinzurechnungJahr: cents("Hinzurechnungsbetrag im Jahr").default(0),
  ohneSteuerId: z.enum(["", "klasse6", "voraussichtlich"]).default(""),
  sonderzahlungen: cents("Sonderzahlungen").default(0),
  uebergangsbereich: z.boolean().default(true),
  stundenlohn: cents("Stundenlohn").min(1, "Der Stundenlohn fehlt").nullable().default(null),
  arbeitszeit: z
    .array(z.number().int().min(0).max(2400))
    .refine((tage) => tage.length === 0 || tage.length === 7, "Die Arbeitszeit braucht sieben Wochentage")
    .default([]),
  arbeitetFeiertags: z.boolean().default(false),
  urlaubstage: z.number().int().min(0).max(3650).nullable().default(null),
  schluesselNotiz: text(300),
  gruppe: z.enum(["", ...(Object.keys(BESCHAEFTIGUNGSGRUPPEN) as Beschaeftigungsgruppe[])]).default(""),
  kurzfristig: z
    .object({ berufsmaessig: z.enum(["", "nein", "ja"]), landwirtschaft: z.boolean(), sofort: z.boolean() })
    .default({ berufsmaessig: "", landwirtschaft: false, sofort: false }),
  pauschal: z.union([z.literal(0), z.literal(20), z.literal(25)]).default(0),
  pauschsteuerSelbst: z.boolean().default(false),
  ...renteFelder,
  fahrraeder: fahrraederSchema.default([]),
  vorsorge: vorsorgeSchema.default([]),
  vwl: vwlSchema.default([]),
};
const zusatzSchema = z.object(lohnZusatzFelder) satisfies z.ZodType<LohnZusatz, unknown>;
const OHNE_ZUSATZ: LohnZusatz = zusatzSchema.parse({});

const weitereSchema = z
  .object({
    arbeitgeber: z.string().trim().min(1, "Der Arbeitgeber der weiteren Beschäftigung fehlt").max(100),
    art: z.enum(Object.keys(WEITERE_ARTEN) as [WeitereBeschaeftigung["art"], ...WeitereBeschaeftigung["art"][]]),
    von: isoDate,
    bis: isoDate.nullable().default(null),
    entgelt: cents("Entgelt der weiteren Beschäftigung").default(0),
    arbeitstage: z.number().int().min(0).max(366).nullable().default(null),
    kvFrei: z.boolean().nullable().default(null),
  })
  .refine((w) => w.bis === null || w.bis >= w.von, "Das Ende der weiteren Beschäftigung liegt vor ihrem Beginn")
  .refine((w) => w.art !== "kurzfristig" || w.bis !== null, "Eine kurzfristige Beschäftigung braucht ihr Ende")
  .refine((w) => w.art === "kurzfristig" || w.entgelt > 0, "Das Entgelt der weiteren Beschäftigung fehlt");

export const personAngabenSchema = z.object({
  geschlecht: z.enum(["", "w", "m", "d", "x"]).default(""),
  titel: text(20),
  namenszusatz: text(60),
  geburtsname: text(100),
  geburtsort: text(100),
  geburtsland: text(60),
  staatsangehoerigkeit: text(60),
  familienstand: z.enum(["", "ledig", "verheiratet", "geschieden", "verwitwet"]).default(""),
  elternteil: z.boolean().default(false),
  kinder: z
    .array(
      z.object({
        vorname: text(100),
        geburtsdatum: isoDate,
        nachweisAm: isoDate.nullable().default(null),
        digital: z.boolean().default(false),
      }),
    )
    .max(20)
    .nullable()
    .default(null),
  austrittsgrund: text(200),
  vorherigeBeschaeftigungId: z.uuid().nullable().default(null),
  weitere: z.array(weitereSchema).max(20).default([]),
  rvAntragAm: isoDate.nullable().default(null),
  rvAufhebungAm: isoDate.nullable().default(null),
}) satisfies z.ZodType<PersonAngaben, unknown>;

/** Lohndaten einer Zeile, die noch keine Fassung hat */
const ausZeile = (e: EmployeeRow): LohnWerte => werteVon({ ...OHNE_ZUSATZ, ...e });

/** Nur die Felder, die in einer Fassung stehen */
export function werteVon(e: LohnWerte): LohnWerte {
  const felder = [...LOHN_SPALTEN, ...Object.keys(OHNE_ZUSATZ)] as (keyof LohnWerte)[];
  return Object.fromEntries(felder.map((k) => [k, e[k]])) as unknown as LohnWerte;
}

const monatsanfang = (jahr: number, monat: number) => `${jahr}-${String(monat).padStart(2, "0")}-01`;
const laufenderMonat = () => `${germanDay(new Date()).slice(0, 7)}-01`;

/** Fassung, die am Tag gilt; vor der ersten die erste */
const fassungAm = <T extends { gueltigAb: string }>(fassungen: readonly T[], tag: string): T | undefined =>
  fassungen.findLast((v) => v.gueltigAb <= tag) ?? fassungen[0];

/** Pflegemerkmale eines Monats aus den Geburtsdaten der Kinder; leer, solange sie nicht erfasst sind */
export function pflegeImMonat(
  e: { geburtsdatum: string; eintritt: string },
  person: PersonAngaben | null,
  jahr: number,
  monat: number,
): Partial<Pflegemerkmale> {
  if (!person?.kinder) return {};
  return pflegemerkmale({ geburtsdatum: e.geburtsdatum, eintritt: e.eintritt, elternteil: person.elternteil, kinder: person.kinder }, jahr, monat);
}

export interface Lohndaten {
  /** Mitarbeiter, wie er im Monat gilt: Fassung des Monats, Pflegemerkmale aus den Geburtsdaten der Kinder */
  imMonat: (e: EmployeeRow, jahr: number, monat: number) => Employee;
  angaben: (id: string) => PersonAngaben | null;
  fassungen: (id: string) => { id: string; gueltigAb: string; werte: LohnWerte }[];
  /** Wann die Daten, die im Monat gelten, zuletzt geändert wurden; null, solange nur die Zeile in `employees` gilt */
  geaendertAm: (id: string, jahr: number, monat: number) => Date | null;
}

/** Fassungen und Angaben zur Person der genannten Mitarbeiter, einmal gelesen für beliebig viele Monate */
export async function ladeLohndaten(q: Db | Tx, ids: readonly string[]): Promise<Lohndaten> {
  const [versionen, personen] =
    ids.length === 0
      ? [[], []]
      : [
          await q
            .select()
            .from(mitarbeiterVersionen)
            .where(inArray(mitarbeiterVersionen.employeeId, [...ids]))
            .orderBy(asc(mitarbeiterVersionen.gueltigAb)),
          await q
            .select()
            .from(mitarbeiterAngaben)
            .where(inArray(mitarbeiterAngaben.id, [...ids])),
        ];
  const fassungen = new Map<string, typeof versionen>();
  for (const v of versionen) fassungen.set(v.employeeId, [...(fassungen.get(v.employeeId) ?? []), v]);
  const angaben = new Map(personen.map((p) => [p.id, p.angaben]));
  const angabenVom = new Map(personen.map((p) => [p.id, p.updatedAt]));
  const kassen = await ladeKassen(q);
  const fehlzeiten = await ladeFehlzeiten(q, ids);
  const mitZuschuss = await schutzfristenMitZuschuss(q, ids);
  return {
    angaben: (id) => angaben.get(id) ?? null,
    geaendertAm(id, jahr, monat) {
      const fassung = fassungAm(fassungen.get(id) ?? [], monatsanfang(jahr, monat));
      const kasse = fassung && kassen.geaendertAm(fassung.werte.krankenkasseBetriebsnummer, jahr, monat);
      const zeiten = [fassung?.updatedAt, angabenVom.get(id), kasse].filter((t) => t != null);
      return zeiten.length === 0 ? null : new Date(Math.max(...zeiten.map(Number)));
    },
    fassungen: (id) => fassungen.get(id) ?? [],
    imMonat(e, jahr, monat) {
      const werte = { ...OHNE_ZUSATZ, ...fassungAm(fassungen.get(e.id) ?? [], monatsanfang(jahr, monat))?.werte };
      const person = angaben.get(e.id) ?? null;
      const zusammen = kassen.mitSaetzen({ ...e, ...werte, ...pflegeImMonat(e, person, jahr, monat) }, jahr, monat);
      const mehrfach = mehrfachVon(zusammen, person?.weitere, jahr, monat);
      const versicherung = versicherungImMonat(zusammen, jahr, monat);
      return {
        ...zusammen,
        rvBefreit: rvBefreitImMonat(zusammen.rvBefreit, person, jahr, monat),
        ...(mehrfach ? { mehrfach } : {}),
        ...(versicherung ? { versicherung } : {}),
        kinderUngeklaert: !person?.kinder && !zusammen.kinderlosenzuschlag && zusammen.kinderUnter25 === 0,
        fehlzeiten: fehlzeiten.get(e.id) ?? [],
        ...(mitZuschuss.has(e.id) ? { mitZuschuss: mitZuschuss.get(e.id)! } : {}),
      };
    },
  };
}

/** Lohndaten des Monats zu Zeilen aus `employees` */
export async function imMonat(q: Db | Tx, rows: EmployeeRow[], year: number, month: number): Promise<Employee[]> {
  const daten = await ladeLohndaten(
    q,
    rows.map((e) => e.id),
  );
  return rows.map((e) => daten.imMonat(e, year, month));
}

/** Mitarbeiter mit dem Stand des laufenden Monats, für Listen und das Formular */
export async function imLaufendenMonat(q: Db | Tx, rows: EmployeeRow[]): Promise<Employee[]> {
  const [jahr, monat] = laufenderMonat().split("-").map(Number) as [number, number];
  return imMonat(q, rows, jahr, monat);
}

/** Lohndaten, mit denen eine Abrechnung gerechnet ist; was sie nicht festhält, kommt aus der Zeile */
function ausAbrechnung(e: EmployeeRow, m: PayslipMitarbeiter): LohnWerte {
  const { lohn } = m;
  const privat = lohn.kv.art === "privat" ? lohn.kv : null;
  return werteVon({
    ...ausZeile(e),
    art: lohn.art,
    monatsgehalt: lohn.monatsgehalt,
    dienstwagen: lohn.dienstwagen ?? null,
    steuerklasse: lohn.steuerklasse,
    faktor: lohn.faktor,
    kinderfreibetraege: lohn.kinderfreibetraege,
    konfession: lohn.konfession,
    krankenversicherung: lohn.kv.art,
    krankenkasse: m.krankenkasse,
    krankenkasseBetriebsnummer: m.krankenkasseBetriebsnummer,
    ...(lohn.kv.art === "gesetzlich" ? { zusatzbeitrag: lohn.kv.zusatzbeitrag } : {}),
    ...(privat ? { pkvBasisbeitrag: privat.basisbeitrag, pkvZuschuss: privat.arbeitgeberzuschuss } : {}),
    ...lohn.pflege,
    u1Satz: lohn.umlagen.u1,
    u2Satz: lohn.umlagen.u2,
    ...lohn.minijob,
    gruppe: gruppeVon(lohn),
    ...(lohn.kurzfristig ? { kurzfristig: lohn.kurzfristig } : {}),
    pauschal: lohn.pauschal ?? 0,
    pauschsteuerSelbst: lohn.pauschsteuerSelbst ?? false,
    fahrraeder: [...(lohn.fahrraeder ?? [])],
    personengruppe: m.personengruppe,
    beitragsgruppen: m.beitragsgruppen,
    taetigkeitsschluessel: m.taetigkeitsschluessel,
    statusfeststellung: m.statusfeststellung,
  });
}

/**
 * Fassungen für jemanden, der noch keine hat: Festgeschriebene Monate behalten die Daten, mit denen sie gerechnet sind, die
 * Zeile gilt ab dem Monat nach der letzten Abrechnung. Ohne Abrechnung gilt sie seit dem Eintritt.
 */
async function ersteFassungen(tx: Tx, e: EmployeeRow): Promise<(typeof mitarbeiterVersionen.$inferInsert)[]> {
  const p = schema.payslips;
  const abrechnungen = await tx
    .select({ year: p.year, month: p.month, mitarbeiter: p.mitarbeiter })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, e.id), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(asc(p.year), asc(p.month));
  const eintritt = `${e.eintritt.slice(0, 7)}-01`;
  const letzte = abrechnungen.at(-1);
  const staende = [
    ...abrechnungen.map((a) => ({ gueltigAb: monatsanfang(a.year, a.month), werte: ausAbrechnung(e, a.mitarbeiter) })),
    { gueltigAb: letzte ? monatsanfang(letzte.month === 12 ? letzte.year + 1 : letzte.year, (letzte.month % 12) + 1) : eintritt, werte: ausZeile(e) },
  ];
  return staende
    .filter((s, i) => i === 0 || !isDeepStrictEqual(s.werte, staende[i - 1]!.werte))
    .map((s, i) => ({ employeeId: e.id, werte: s.werte, gueltigAb: i === 0 && eintritt < s.gueltigAb ? eintritt : s.gueltigAb }));
}

/**
 * Schreibt geänderte Lohndaten ab einem Monat; ohne `ab` berichtigt es die Fassung, die heute gilt. Geändert ist, was vom
 * Stand des laufenden Monats abweicht, denn den zeigt das Formular. Es gilt auch in späteren Fassungen, solange sie den
 * bisherigen Wert hatten: Wer rückwirkend das Gehalt ändert, will nicht, dass eine schon eingetragene neue Krankenkasse
 * das alte Gehalt zurückbringt. Mit `absolut` sind es die Werte ab dem Monat selbst, wie sie ein Abruf der ELStAM nennt; geändert
 * ist dann, was vom Stand dieses Monats abweicht. Gibt die Lohndaten des laufenden Monats zurück.
 */
export async function speichereLohndaten(
  tx: Tx,
  vorher: EmployeeRow,
  neu: Partial<LohnWerte>,
  ab: string | null,
  { absolut = false }: { absolut?: boolean } = {},
): Promise<LohnWerte> {
  const zeilen = await tx
    .select()
    .from(mitarbeiterVersionen)
    .where(eq(mitarbeiterVersionen.employeeId, vorher.id))
    .orderBy(asc(mitarbeiterVersionen.gueltigAb))
    .for("update");
  // Ein später eingeführtes Feld fehlt in älteren Fassungen; seine Vorgabe ist keine Änderung
  const gespeichert = zeilen.map((v) => ({ ...v, werte: { ...OHNE_ZUSATZ, ...v.werte } }));
  const heute = laufenderMonat();
  if (gespeichert.length === 0) {
    gespeichert.push(
      ...(await tx
        .insert(mitarbeiterVersionen)
        .values(await ersteFassungen(tx, vorher))
        .returning()),
    );
    gespeichert.sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  }
  const angezeigt = fassungAm(gespeichert, heute)!;
  // Vor der ersten Fassung gilt die erste; eine Änderung davor berichtigt sie
  const beginn = ab === null ? angezeigt.gueltigAb : ab < gespeichert[0]!.gueltigAb ? gespeichert[0]!.gueltigAb : ab;
  const bisher = fassungAm(gespeichert, beginn)!;
  const verglichen = (absolut ? bisher : angezeigt).werte;
  const geaendert = (Object.keys(neu) as (keyof LohnWerte)[]).filter((k) => !isDeepStrictEqual(neu[k] ?? null, verglichen[k] ?? null));
  if (geaendert.length === 0) return angezeigt.werte;

  const mit = (werte: LohnWerte, felder: Iterable<keyof LohnWerte>): LohnWerte => ({ ...werte, ...Object.fromEntries([...felder].map((k) => [k, neu[k]])) });
  const offen = new Set(geaendert);
  const fassungen = gespeichert.map((v) => {
    if (v.gueltigAb < beginn) return v;
    if (v.gueltigAb === beginn) return { ...v, werte: mit(v.werte, geaendert) };
    for (const k of offen) if (!isDeepStrictEqual(v.werte[k] ?? null, bisher.werte[k] ?? null)) offen.delete(k);
    return { ...v, werte: mit(v.werte, offen) };
  });
  for (const v of fassungen) {
    if (gespeichert.includes(v)) continue;
    await tx.update(mitarbeiterVersionen).set({ werte: v.werte, updatedAt: new Date() }).where(eq(mitarbeiterVersionen.id, v.id));
  }
  if (bisher.gueltigAb !== beginn) {
    const [angelegt] = await tx
      .insert(mitarbeiterVersionen)
      .values({ employeeId: vorher.id, gueltigAb: beginn, werte: mit(bisher.werte, geaendert) })
      .returning();
    fassungen.push(angelegt!);
    fassungen.sort((a, b) => a.gueltigAb.localeCompare(b.gueltigAb));
  }
  if (geaendert.includes("dienstwagen")) pruefeMethode(fassungen);
  return fassungAm(fassungen, heute)!.werte;
}

function pruefeMethode(fassungen: readonly { gueltigAb: string; werte: LohnWerte }[]): void {
  const jahr = methodenwechsel(fassungen.map((v) => ({ gueltigAb: v.gueltigAb, dienstwagen: v.werte.dienstwagen })));
  if (jahr === null) return;
  throw new UserError(
    `Wie der Dienstwagen bewertet wird, gilt für das ganze Jahr ${jahr} (BMF-Schreiben vom 3. März 2022, Rn. 13 und 41). Lass die Änderung ab Januar gelten.`,
  );
}

export async function speichereAngaben(tx: Tx, id: string, angaben: PersonAngaben): Promise<void> {
  await tx
    .insert(mitarbeiterAngaben)
    .values({ id, angaben })
    .onConflictDoUpdate({ target: mitarbeiterAngaben.id, set: { angaben, updatedAt: new Date() } });
}

/** Löscht eine Fassung und gibt die Lohndaten des laufenden Monats zurück; null, wenn es die erste ist, denn sie gilt seit dem Eintritt */
export async function loescheFassung(tx: Tx, employeeId: string, fassungId: string): Promise<LohnWerte | null> {
  const fassungen = await tx
    .select()
    .from(mitarbeiterVersionen)
    .where(eq(mitarbeiterVersionen.employeeId, employeeId))
    .orderBy(asc(mitarbeiterVersionen.gueltigAb))
    .for("update");
  const stelle = fassungen.findIndex((v) => v.id === fassungId);
  if (stelle < 1) return null;
  // Ab jetzt gilt die Fassung davor auch für die Monate der gelöschten
  await tx
    .update(mitarbeiterVersionen)
    .set({ updatedAt: new Date() })
    .where(eq(mitarbeiterVersionen.id, fassungen[stelle - 1]!.id));
  await tx.delete(mitarbeiterVersionen).where(and(eq(mitarbeiterVersionen.id, fassungId), eq(mitarbeiterVersionen.employeeId, employeeId)));
  return fassungAm(
    fassungen.filter((v) => v.id !== fassungId),
    laufenderMonat(),
  )!.werte;
}
