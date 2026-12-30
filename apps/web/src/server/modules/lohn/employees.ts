import {
  BESCHAEFTIGUNGSARTEN,
  currentMonth,
  gerechneteBeitragsgruppen,
  gerechnetePersonengruppe,
  isKapitalgesellschaft,
  KONFESSIONEN,
  monatsgrenzen,
  monatsname,
  type Beschaeftigungsart,
  type Konfession,
  type LohnStammdaten,
  inBasisPoints,
  inCents,
  monatslohn,
} from "@haben/core";
import { isValidIban, isValidIdnr } from "@haben/elster";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import type { PayslipMitarbeiter } from "../../db/schema.ts";
import type { LohnWerte, PersonAngaben } from "../../db/openbuch/lohn.ts";
import { UserError } from "../../errors.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type Kassendaten, kasseAusLohndaten, ladeKassen } from "./krankenkassen.ts";
import {
  type Employee,
  imLaufendenMonat,
  lohnZusatzFelder,
  personAngabenSchema,
  pflegeImMonat,
  speichereAngaben,
  speichereLohndaten,
  werteVon,
} from "./lohndaten.ts";

/*
 * Stammdaten der Mitarbeiter (Lohn, docs/lohn-mitarbeiter.md): Person, Lohnsteuerabzugsmerkmale (ELStAM, von Hand aus
 * dem ELSTER-Portal), Sozialversicherung und Gehalt. Änderbar; eine Abrechnung hält den Stand fest, mit dem sie
 * gerechnet ist. Die Merkmale sind die, die § 4 Abs. 1 LStDV für das Lohnkonto und § 1 Abs. 1 EntgBV für die
 * Entgeltbescheinigung verlangen.
 */

export class LohnError extends UserError {}

export type { Employee } from "./lohndaten.ts";

const isoDate = z.iso.date("Datum im Format JJJJ-MM-TT");
const cents = (label: string) =>
  inCents(
    z
      .number({ error: `${label} fehlt` })
      .int(`${label} in Cent`)
      .min(0, `${label} darf nicht negativ sein`)
      .max(10_000_000_00),
  );
const basisPoints = (label: string) =>
  inBasisPoints(
    z
      .number({ error: `${label} fehlt` })
      .int(`${label} in Basispunkten`)
      .min(0)
      .max(10_000),
  );
const digits = (n: number, label: string) =>
  z
    .string()
    .trim()
    .refine((s) => s === "" || new RegExp(`^\\d{${n}}$`).test(s), `${label} hat ${n} Ziffern`);

export const employeeSchema = z
  .object({
    vorname: z.string().trim().min(1, "Vorname fehlt").max(100),
    nachname: z.string().trim().min(1, "Nachname fehlt").max(100),
    strasse: z.string().trim().max(200).default(""),
    plz: z.string().trim().max(10).default(""),
    ort: z.string().trim().max(100).default(""),
    geburtsdatum: isoDate,
    steuerId: z
      .string()
      .trim()
      .refine((s) => s === "" || isValidIdnr(s), "Die Steuer-ID ist ungültig (11 Ziffern mit Prüfziffer)")
      .default(""),
    steuerklasse: z.number().int().min(1, "Steuerklasse 1 bis 6").max(6, "Steuerklasse 1 bis 6"),
    faktor: z.number().int().min(1, "Faktor größer 0").max(1000, "Faktor höchstens 1,000").default(1000),
    kinderfreibetraege: z
      .number()
      .int()
      .min(0)
      .max(20_000)
      .refine((n) => n % 500 === 0, "Kinderfreibeträge in Schritten von 0,5")
      .default(0),
    konfession: z
      .enum(Object.keys(KONFESSIONEN) as [Konfession, ...Konfession[]])
      .nullable()
      .default(null),
    art: z.enum(Object.keys(BESCHAEFTIGUNGSARTEN) as [Beschaeftigungsart, ...Beschaeftigungsart[]]),
    monatsgehalt: cents("Monatsgehalt").min(1, "Monatsgehalt fehlt"),
    krankenversicherung: z.enum(["gesetzlich", "privat"]).default("gesetzlich"),
    krankenkasse: z.string().trim().max(100).default(""),
    krankenkasseBetriebsnummer: digits(8, "Die Betriebsnummer der Krankenkasse").default(""),
    zusatzbeitrag: basisPoints("Zusatzbeitrag").default(0),
    pkvBasisbeitrag: cents("Beitrag zur privaten Basisabsicherung").default(0),
    pkvZuschuss: cents("Zuschuss zur privaten Versicherung").default(0),
    kinderlosenzuschlag: z.boolean().default(false),
    kinderUnter25: z.number().int().min(0).max(20).default(0),
    u1Satz: basisPoints("U1").nullable().default(null),
    u2Satz: basisPoints("U2").default(0),
    rvBefreit: z.boolean().default(false),
    pauschsteuer: z.boolean().default(true),
    personengruppe: digits(3, "Der Personengruppenschlüssel").default(""),
    beitragsgruppen: digits(4, "Der Beitragsgruppenschlüssel").default(""),
    taetigkeitsschluessel: digits(9, "Der Tätigkeitsschlüssel").default(""),
    svNummer: z
      .string()
      .trim()
      .toUpperCase()
      .refine((s) => s === "" || /^\d{8}[A-Z]\d{3}$/.test(s), "Die Versicherungsnummer hat 12 Stellen (8 Ziffern, Buchstabe, 3 Ziffern)")
      .default(""),
    statusfeststellung: z.enum(["", "beantragt", "versicherungsfrei", "versicherungspflichtig"]).default(""),
    eintritt: isoDate,
    austritt: isoDate.nullable().default(null),
    iban: z
      .string()
      .transform((s) => s.replace(/\s+/g, "").toUpperCase())
      .refine((s) => s === "" || isValidIban(s), "Die IBAN ist ungültig")
      .default(""),
    ...lohnZusatzFelder,
  })
  .refine((e) => e.austritt === null || e.austritt >= e.eintritt, { message: "Der Austritt liegt vor dem Eintritt", path: ["austritt"] })
  .refine((e) => e.steuerklasse === 4 || e.faktor === 1000, { message: "Einen Faktor gibt es nur in Steuerklasse IV", path: ["faktor"] })
  .refine((e) => !(e.kinderlosenzuschlag && e.kinderUnter25 > 0), {
    message: "Mit Kindern fällt kein Zuschlag für Kinderlose an",
    path: ["kinderlosenzuschlag"],
  });

export type EmployeeInput = z.input<typeof employeeSchema>;

/** Alle Mitarbeiter mit dem Stand des laufenden Monats */
export async function listEmployees(q: Db | Tx = db): Promise<Employee[]> {
  return imLaufendenMonat(q, await q.select().from(schema.employees).orderBy(asc(schema.employees.personalnummer)));
}

/** Ob je ein Mitarbeiter angelegt wurde, auch ein ausgetretener (Menüpunkt SV-Meldeportal) */
export async function hasEmployees(q: Db | Tx = db): Promise<boolean> {
  const [row] = await q.select({ id: schema.employees.id }).from(schema.employees).limit(1);
  return row !== undefined;
}

export async function getEmployee(id: string, q: Db | Tx = db): Promise<Employee | null> {
  const [row] = await q.select().from(schema.employees).where(eq(schema.employees.id, id));
  return row ? (await imLaufendenMonat(q, [row]))[0]! : null;
}

export const saveOptionenSchema = z.object({
  /** Monat, ab dem geänderte Lohndaten gelten; null berichtigt die, die heute gelten */
  gueltigAb: z
    .string()
    .regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM")
    .nullable()
    .default(null),
  angaben: personAngabenSchema.nullable().default(null),
});

/** Beim Stundenlohn folgt der übliche Monatslohn aus der vereinbarten Arbeitszeit; nach ihm richten sich Minijob, Midijob und Schätzung */
export function mitUeblichemMonat<T extends Pick<Employee, "stundenlohn" | "arbeitszeit" | "monatsgehalt" | "art">>(data: T): T {
  if (data.stundenlohn === null) return data;
  if (data.art === "ggf") throw new LohnError("Einen Stundenlohn gibt es für Gesellschafter-Geschäftsführer nicht.");
  const wochenstunden = data.arbeitszeit.reduce((s, n) => s + n, 0);
  if (wochenstunden === 0) throw new LohnError("Zum Stundenlohn fehlt die vereinbarte Arbeitszeit je Wochentag.");
  return { ...data, monatsgehalt: monatslohn(data.stundenlohn, wochenstunden) };
}

/** Legt einen Mitarbeiter an (id null) oder ändert ihn; gibt die id zurück */
export async function saveEmployee(actor: string, id: string | null, input: EmployeeInput, optionen: z.input<typeof saveOptionenSchema> = {}): Promise<string> {
  const eingabe = mitUeblichemMonat(employeeSchema.parse(input));
  const { gueltigAb, angaben } = saveOptionenSchema.parse(optionen);
  const { year, month } = currentMonth();
  const beginn = gueltigAb ? `${gueltigAb}-01` : `${eingabe.eintritt.slice(0, 7)}-01`;
  // Kasse mit hinterlegten Sätzen: Die gelten, nicht was im Formular steht
  const kassen = await ladeKassen();
  const data = { ...eingabe, ...(eingabe.art === "beschaeftigt" ? kassen.saetzeAm(eingabe.krankenkasseBetriebsnummer, beginn) : {}) };
  // Wie die Buchung (lohnBuchung in @haben/core): im Einzelunternehmen ist der Lohn des Inhabers eine Entnahme. Ein
  // Bestand aus der Zeit vor der Rechtsform bleibt änderbar, etwa für den Austritt; das Formular bietet seine Art weiter an.
  if (data.art === "ggf" && !isKapitalgesellschaft((await loadCompany()).rechtsform) && (!id || (await getEmployee(id))?.art !== "ggf")) {
    throw new LohnError("Einen Gesellschafter-Geschäftsführer gibt es nur in GmbH und UG; im Einzelunternehmen ist der Lohn des Inhabers eine Entnahme.");
  }
  return withActor(actor, async (tx) => {
    if (id) {
      const [vorher] = await tx.select().from(schema.employees).where(eq(schema.employees.id, id)).for("update");
      if (!vorher) throw new LohnError("Den Mitarbeiter gibt es nicht.");
      if (data.austritt !== vorher.austritt) await pruefeAustritt(tx, id, data.austritt);
      const heute = await speichereLohndaten(tx, vorher, geaenderteWerte(data, angaben, vorher, kassen), gueltigAb && `${gueltigAb}-01`);
      await kasseAusLohndaten(tx, data, gueltigAb ? `${gueltigAb}-01` : `${year}-${String(month).padStart(2, "0")}-01`);
      await tx
        .update(schema.employees)
        .set({ ...spalten({ ...data, ...heute }), ...pflegeImMonat(data, angaben, year, month), updatedAt: new Date() })
        .where(eq(schema.employees.id, id));
      if (angaben) await speichereAngaben(tx, id, angaben);
      return id;
    }
    return legeAn(tx, data, angaben);
  });
}

/** Neue Zeile mit der ersten Fassung ihrer Lohndaten; ohne `nummer` die nächste freie Personalnummer */
export async function legeAn(tx: Tx, data: z.output<typeof employeeSchema>, angaben: PersonAngaben | null, nummer: number | null = null): Promise<string> {
  const { year, month } = currentMonth();
  // Nacheinander, damit zwei gleichzeitige Anlagen nicht dieselbe Nummer ziehen
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('haben.personalnummer'))`);
  const [last] = await tx.select({ n: sql<number>`coalesce(max(${schema.employees.personalnummer}), 0)::int` }).from(schema.employees);
  const [row] = await tx
    .insert(schema.employees)
    .values({ ...spalten(data), ...pflegeImMonat(data, angaben, year, month), personalnummer: nummer ?? (last?.n ?? 0) + 1 })
    .returning();
  await speichereLohndaten(tx, row!, werteVon(data), null);
  await kasseAusLohndaten(tx, data, `${data.eintritt.slice(0, 7)}-01`);
  if (angaben) await speichereAngaben(tx, row!.id, angaben);
  return row!.id;
}

/** Letzte festgeschriebene, nicht stornierte Abrechnung */
export async function letzteFestgeschriebene(q: Db | Tx, employeeId: string): Promise<{ year: number; month: number } | null> {
  const p = schema.payslips;
  const [letzte] = await q
    .select({ year: p.year, month: p.month })
    .from(p)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, p.id))
    .where(and(eq(p.employeeId, employeeId), isNotNull(p.lockedAt), isNull(schema.payslipCancellations.id)))
    .orderBy(desc(p.year), desc(p.month))
    .limit(1);
  return letzte ?? null;
}

/** Ein Austritt vor dem Ende des letzten festgeschriebenen Monats widerspricht dessen Abrechnung, sie rechnet ganze Monate */
export async function pruefeAustritt(q: Db | Tx, employeeId: string, austritt: string | null): Promise<void> {
  if (austritt === null) return;
  const letzte = await letzteFestgeschriebene(q, employeeId);
  if (letzte && austritt < monatsgrenzen(letzte.year, letzte.month).letzter) {
    throw new LohnError(
      `Für ${monatsname(letzte.year, letzte.month)} ist schon ein ganzer Monat festgeschrieben. Storniere die Abrechnung, bevor du ein früheres Ende einträgst.`,
    );
  }
}

/**
 * Mit erfassten Kindern zeigt das Formular ihre Folgen im laufenden Monat, mit einer hinterlegten Kasse deren Sätze; beides
 * ist keine Änderung der Fassung
 */
function geaenderteWerte(
  data: z.output<typeof employeeSchema>,
  angaben: PersonAngaben | null,
  vorher: Pick<LohnWerte, "krankenkasseBetriebsnummer">,
  kassen: Kassendaten,
): Partial<LohnWerte> {
  const { kinderUnter25, kinderlosenzuschlag, zusatzbeitrag, u1Satz, u2Satz, ...werte } = werteVon(data);
  const nummer = data.krankenkasseBetriebsnummer;
  const vonDerKasse = data.art === "beschaeftigt" && nummer === vorher.krankenkasseBetriebsnummer && kassen.saetzeAm(nummer, data.eintritt) !== null;
  const vomBetrieb = data.art === "minijob" && kassen.u1Teilnahme(currentMonth().year) !== null;
  return {
    ...werte,
    ...(angaben?.kinder ? {} : { kinderUnter25, kinderlosenzuschlag }),
    ...(vonDerKasse ? {} : { zusatzbeitrag, u2Satz, ...(vomBetrieb ? {} : { u1Satz }) }),
  };
}

/** Ohne die Felder, die nur in den Fassungen stehen (lohndaten.ts) */
function spalten(data: z.output<typeof employeeSchema>) {
  return Object.fromEntries(Object.entries(data).filter(([k]) => !(k in lohnZusatzFelder))) as Omit<typeof data, keyof typeof lohnZusatzFelder>;
}

const monat = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM");

/** Zeiträume ohne Lohn in Haben (#2100); geordnet nach Beginn, ohne Überschneidung, damit jeder Monat einen Grund hat */
export const lohnVermerkeSchema = z
  .array(
    z
      .object({ von: monat, bis: monat.nullable(), grund: z.enum(["extern", "ruhend"]) })
      .refine((v) => v.bis === null || v.bis >= v.von, { message: "Das Ende liegt vor dem Beginn", path: ["bis"] }),
  )
  .max(50)
  .transform((vermerke) => vermerke.toSorted((a, b) => a.von.localeCompare(b.von)))
  .refine((vermerke) => vermerke.every((v, i) => i === 0 || (vermerke[i - 1]!.bis !== null && vermerke[i - 1]!.bis! < v.von)), {
    message: "Die Zeiträume überschneiden sich",
  });

/** Ersetzt die Vermerke „kein Lohn in Haben“ einer Person */
export async function saveLohnVermerke(actor: string, id: string, input: z.input<typeof lohnVermerkeSchema>): Promise<void> {
  const parsed = lohnVermerkeSchema.safeParse(input);
  if (!parsed.success) throw new LohnError(parsed.error.issues.map((i) => i.message).join(" "));
  await withActor(actor, async (tx) => {
    const [row] = await tx
      .update(schema.employees)
      .set({ lohnVermerke: parsed.data, updatedAt: new Date() })
      .where(eq(schema.employees.id, id))
      .returning({ id: schema.employees.id });
    if (!row) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  });
}

/** Was die Rechnung aus den Stammdaten braucht (`lohnabrechnung` in @haben/core) */
export function lohnStammdaten(e: Employee): LohnStammdaten {
  return {
    art: e.art,
    monatsgehalt: e.monatsgehalt,
    eintritt: e.eintritt,
    austritt: e.austritt,
    steuerklasse: e.steuerklasse as LohnStammdaten["steuerklasse"],
    faktor: e.faktor,
    kinderfreibetraege: e.kinderfreibetraege,
    konfession: e.konfession,
    kv: krankenversicherung(e),
    pflege: { kinderlosenzuschlag: e.kinderlosenzuschlag, kinderUnter25: e.kinderUnter25 },
    umlagen: { u1: e.u1Satz, u2: e.u2Satz },
    minijob: { rvBefreit: e.rvBefreit, pauschsteuer: e.pauschsteuer },
    ...(e.stundenlohn === null ? {} : { stundenlohn: e.stundenlohn }),
    ...(e.freibetrag ? { freibetrag: e.freibetrag } : {}),
    ...(e.hinzurechnung ? { hinzurechnung: e.hinzurechnung } : {}),
    ...(e.freibetragJahr ? { freibetragJahr: e.freibetragJahr } : {}),
    ...(e.hinzurechnungJahr ? { hinzurechnungJahr: e.hinzurechnungJahr } : {}),
    ...(e.sonderzahlungen ? { sonderzahlungen: e.sonderzahlungen } : {}),
    ...(e.uebergangsbereich ? {} : { uebergangsbereich: false }),
  };
}

function krankenversicherung(e: Employee): LohnStammdaten["kv"] {
  const beschaeftigt = e.art === "beschaeftigt";
  if (e.krankenversicherung === "gesetzlich")
    return { art: "gesetzlich", zusatzbeitrag: e.zusatzbeitrag, ...(beschaeftigt ? { freiwillig: e.kvFreiwillig } : {}) };
  // Den Zuschuss Beschäftigter rechnet die Sozialversicherung aus den tatsächlichen Beiträgen
  return beschaeftigt
    ? { art: "privat", basisbeitrag: e.pkvBasisbeitrag, arbeitgeberzuschuss: 0, beitragKv: e.pkvBeitragKv, beitragPv: e.pkvBeitragPv }
    : { art: "privat", basisbeitrag: e.pkvBasisbeitrag, arbeitgeberzuschuss: e.pkvZuschuss };
}

/** Stand der Stammdaten, den eine Abrechnung festhält */
export function payslipMitarbeiter(e: Employee): PayslipMitarbeiter {
  const m: PayslipMitarbeiter = {
    personalnummer: e.personalnummer,
    vorname: e.vorname,
    nachname: e.nachname,
    strasse: e.strasse,
    plz: e.plz,
    ort: e.ort,
    geburtsdatum: e.geburtsdatum,
    steuerId: e.steuerId,
    svNummer: e.svNummer,
    krankenkasse: e.krankenkasse,
    krankenkasseBetriebsnummer: e.krankenkasseBetriebsnummer,
    personengruppe: e.personengruppe,
    beitragsgruppen: e.beitragsgruppen,
    taetigkeitsschluessel: e.taetigkeitsschluessel,
    statusfeststellung: e.statusfeststellung,
    iban: e.iban,
    ...(!e.steuerId && e.ohneSteuerId ? { ohneSteuerId: e.ohneSteuerId } : {}),
    lohn: lohnStammdaten(e),
  };
  // Ohne eigene Schlüssel die, mit denen gerechnet wird
  return {
    ...m,
    personengruppe: m.personengruppe || (gerechnetePersonengruppe(m) ?? ""),
    beitragsgruppen: m.beitragsgruppen || (gerechneteBeitragsgruppen(m) ?? ""),
  };
}

/** Volle Monate, für die ohne Steuer-ID die voraussichtlichen Merkmale gelten dürfen (§ 39c Abs. 1 Satz 2 EStG), einschließlich des ersten */
const VORAUSSICHTLICH_MONATE = 3;

/** Ohne Steuer-ID geht es nur mit Steuerklasse VI oder für drei Monate mit den voraussichtlichen Merkmalen (§ 39c Abs. 1 EStG) */
export function steuerIdEntbehrlich(m: Pick<PayslipMitarbeiter, "lohn" | "ohneSteuerId">, { year, month }: { year: number; month: number }): boolean {
  if (m.ohneSteuerId === "klasse6") return m.lohn.steuerklasse === 6;
  if (m.ohneSteuerId !== "voraussichtlich") return false;
  const [jahr, erster] = m.lohn.eintritt.split("-").map(Number) as [number, number];
  return (year - jahr) * 12 + month - erster < VORAUSSICHTLICH_MONATE;
}

/**
 * Angaben, die für eine Entgeltbescheinigung fehlen (§ 1 Abs. 1 EntgBV): Anschrift, Steuer-ID, bei Beschäftigten mit
 * Sozialversicherung die Einzugsstelle. Die Abrechnung lässt sich trotzdem rechnen; festschreiben lässt Haben erst, wenn
 * nichts fehlt. Die Versicherungsnummer sperrt nicht, sie steht als Hinweis an der Abrechnung: Bei neuen Beschäftigten
 * fehlt sie oft noch und lässt sich bei der Datenstelle der Rentenversicherung abfragen (§ 28a Abs. 3a SGB IV).
 */
export function fehlendeAngaben(m: PayslipMitarbeiter, monat: { year: number; month: number }): string[] {
  const fehlt: string[] = [];
  if (!m.strasse || !m.plz || !m.ort) fehlt.push("Anschrift");
  if (!m.steuerId && !steuerIdEntbehrlich(m, monat)) fehlt.push("Steuer-ID");
  // Im Minijob ist die Minijob-Zentrale Einzugsstelle, sonst die Krankenkasse
  if (m.lohn.art === "beschaeftigt" && (!m.krankenkasse || !m.krankenkasseBetriebsnummer)) fehlt.push("Krankenkasse mit Betriebsnummer");
  return fehlt;
}

const OHNE_STEUER_ID = {
  klasse6: "Steuerklasse VI, weil die Steuer-ID fehlt (§ 39c Abs. 1 Satz 1 EStG). Sobald die Merkmale abgerufen sind, rechnest du die Monate neu.",
  voraussichtlich:
    "Mit den voraussichtlichen Steuermerkmalen gerechnet, weil die Steuer-ID ohne Verschulden fehlt. Das geht höchstens drei Kalendermonate, danach gilt rückwirkend Steuerklasse VI (§ 39c Abs. 1 Satz 2 und 3 EStG).",
};

/** Hinweise, die die Abrechnung nicht verhindern */
export function hinweiseZuStammdaten(m: PayslipMitarbeiter): string[] {
  return [...(!m.steuerId && m.ohneSteuerId ? [OHNE_STEUER_ID[m.ohneSteuerId]] : []), ...hinweiseZurVersicherung(m)];
}

function hinweiseZurVersicherung(m: PayslipMitarbeiter): string[] {
  if (m.lohn.art !== "ggf" && !m.svNummer) {
    return ["Die Versicherungsnummer fehlt noch. Trag sie nach, sobald sie da ist; die nächste Abrechnung nennt sie dann."];
  }
  if (m.lohn.art !== "ggf" || m.statusfeststellung === "versicherungsfrei") return [];
  if (m.statusfeststellung === "versicherungspflichtig") {
    return ["Die Statusfeststellung hat Versicherungspflicht ergeben: als sozialversicherungspflichtig Beschäftigten abrechnen."];
  }
  return [
    "Ohne Beiträge zur Sozialversicherung, solange die Statusfeststellung (§ 7a SGB IV) keine Versicherungsfreiheit ergeben hat; das Ergebnis der Clearingstelle in den Stammdaten eintragen.",
  ];
}
