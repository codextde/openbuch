import { isDeepStrictEqual } from "node:util";
import {
  type Bundesland,
  type EinmalzahlungEingabe,
  gerechneteBeitragsgruppen,
  gerechnetePersonengruppe,
  lohnabrechnung,
  type LohnabrechnungErgebnis,
  monatsgrenzen,
  monatsname,
  inCents,
  type Ueberschreitung,
} from "@haben/core";
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import type { LohnVermerk, PayslipMitarbeiter } from "../../db/schema.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { abrechnungPdf } from "./abrechnung-pdf.ts";
import { bucheAbrechnung, bucheStorno, gebuchteAbrechnungen } from "./buchung.ts";
import { type Einmalzahlung, einmalzahlungVon, laufendesEntgelt, mitJahresstand } from "./einmalzahlung.ts";
import { imMonat, ladeLohndaten } from "./lohndaten.ts";
import { ueberschreitung } from "./ueberschreitung.ts";
import { type Employee, fehlendeAngaben, hinweiseZuStammdaten, LohnError, payslipMitarbeiter } from "./employees.ts";
import { storeGeneratedPdf } from "../../erzeugtes-pdf.ts";

/*
 * Lohnabrechnung je Monat und Mitarbeiter: Entwurf rechnen (`lohnabrechnung` in @haben/core), prüfen, festschreiben
 * (gesperrt und versiegelt, mit PDF), stornieren. Nach einem Storno entsteht eine neue Abrechnung desselben Monats, die
 * auf die stornierte verweist; die stornierte bleibt unverändert (GoBD). Festschreiben bucht die Abrechnung ins Journal,
 * ein Storno die Gegenbuchung (buchung.ts).
 */

export type Payslip = typeof schema.payslips.$inferSelect;

const monthSchema = z.object({ year: z.number().int().min(2000).max(2100), month: z.number().int().min(1).max(12) });

export const abrechnenSchema = monthSchema.extend({ zahltag: z.iso.date("Zahltag im Format JJJJ-MM-TT") });
export const entwurfSchema = z.object({
  id: z.uuid(),
  /** Entgelt dieses Monats in Cent; ohne Angabe das Monatsgehalt aus den Stammdaten */
  entgelt: inCents(z.number().int().min(1, "Entgelt fehlt").max(10_000_000_00)).nullable().default(null),
  /** Minijob über der Geringfügigkeitsgrenze: der unvorhersehbare Grund (§ 8 Abs. 1b SGB IV) */
  grund: z.string().trim().max(200).default(""),
  /** Einmalig gezahltes Entgelt neben dem laufenden, etwa Weihnachtsgeld */
  einmalzahlung: z
    .object({
      bezeichnung: z.string().trim().min(1, "Nenn die Einmalzahlung, etwa Weihnachtsgeld.").max(100),
      betrag: inCents(z.number().int().min(1, "Betrag der Einmalzahlung fehlt").max(10_000_000_00)),
      vorarbeitgeber: inCents(z.number().int().min(0).max(10_000_000_00)).nullable().default(null),
    })
    .nullable()
    .default(null),
});
export const festschreibenSchema = z.object({ id: z.uuid(), gegengeprueft: z.boolean().default(false) });
export const stornoSchema = z.object({ id: z.uuid(), grund: z.string().trim().max(500).default("") });

/** Bundesland der Betriebsstätte: Kirchensteuersatz und Pflegeversicherung in Sachsen */
async function bundesland(q: Db | Tx): Promise<Bundesland> {
  const company = await loadCompany(q);
  if (!company.bundesland) throw new LohnError("In den Firmendaten fehlt das Bundesland; davon hängen Kirchensteuer und Pflegeversicherung ab.");
  return company.bundesland;
}

/** Eigene Schlüssel, mit denen OpenBuch nicht rechnet: Auszubildende, Werkstudenten, Rentner und andere haben andere Beiträge */
function andereSchluessel(m: PayslipMitarbeiter): string | null {
  const [gruppe, beitraege] = [gerechnetePersonengruppe(m), gerechneteBeitragsgruppen(m)];
  if (!gruppe || !beitraege || (m.personengruppe === gruppe && m.beitragsgruppen === beitraege)) return null;
  const rat =
    m.lohn.art === "minijob"
      ? "Prüfe Krankenversicherung und Befreiung von der Rentenversicherung in den Stammdaten oder leere die Schlüssel."
      : "Auszubildende, Werkstudenten und Rentner zahlen andere Beiträge; lass sie extern abrechnen. Sonst leere die Schlüssel in den Stammdaten.";
  return `Mit Personengruppe ${m.personengruppe} und Beitragsgruppe ${m.beitragsgruppen} rechnet OpenBuch hier nicht, nur mit ${gruppe} und ${beitraege}. ${rat}`;
}

/** Was in den Stammdaten gegen eine richtige Rechnung spricht */
function stammdatenFehler(m: PayslipMitarbeiter): string | null {
  if (m.lohn.art === "ggf" && m.statusfeststellung === "versicherungspflichtig") {
    return "Die Statusfeststellung hat Versicherungspflicht ergeben; der Mitarbeiter ist kein Gesellschafter-Geschäftsführer ohne SV-Pflicht.";
  }
  return andereSchluessel(m);
}

/** Was nur für diesen Monat gilt */
interface Monatsangaben {
  /** Anderes laufendes Entgelt als das Monatsgehalt */
  entgelt?: number | undefined;
  ueberschreitung?: Ueberschreitung | undefined;
  einmalzahlung?: EinmalzahlungEingabe | undefined;
}

const KINDER_UNGEKLAERT =
  "Es fehlt, ob die Person Kinder hat. Kinderlose ab 23 zahlen einen Zuschlag zur Pflegeversicherung (§ 55 Abs. 3 SGB XI). Beantworte die Frage in den Stammdaten.";

/** Rechnet den Monat für einen Mitarbeiter, ohne zu speichern */
export function berechne(
  e: Employee,
  year: number,
  month: number,
  land: Bundesland,
  angaben: Monatsangaben = {},
): LohnabrechnungErgebnis & { mitarbeiter: PayslipMitarbeiter } {
  const mitarbeiter = payslipMitarbeiter(e);
  if (e.kinderUngeklaert && e.art === "beschaeftigt" && e.krankenversicherung === "gesetzlich") {
    return { ok: false, grund: "ungueltig", meldung: KINDER_UNGEKLAERT, mitarbeiter };
  }
  return berechneStand(mitarbeiter, year, month, land, angaben);
}

/** Rechnet mit einem Stand der Stammdaten, wie ihn auch eine Abrechnung festhält */
function berechneStand(
  mitarbeiter: PayslipMitarbeiter,
  year: number,
  month: number,
  land: Bundesland,
  { entgelt, ueberschreitung, einmalzahlung }: Monatsangaben,
): LohnabrechnungErgebnis & { mitarbeiter: PayslipMitarbeiter } {
  const fehler = stammdatenFehler(mitarbeiter);
  if (fehler) return { ok: false, grund: "ungueltig", meldung: fehler, mitarbeiter };
  const r = lohnabrechnung({
    jahr: year,
    monat: month,
    stammdaten: mitarbeiter.lohn,
    bundesland: land,
    geburtsdatum: mitarbeiter.geburtsdatum,
    ...(entgelt ? { entgelt } : {}),
    ueberschreitung,
    einmalzahlung,
  });
  return r.ok ? { ...r, hinweise: [...hinweiseZuStammdaten(mitarbeiter), ...r.hinweise], mitarbeiter } : { ...r, mitarbeiter };
}

/** Spalten einer Abrechnung aus dem Ergebnis der Rechnung */
function werte(r: Extract<ReturnType<typeof berechne>, { ok: true }>) {
  return {
    mitarbeiter: r.mitarbeiter,
    bestandteile: r.bestandteile,
    brutto: r.brutto,
    steuerBrutto: r.steuerBrutto,
    svBrutto: r.svBrutto,
    pauschalBrutto: r.pauschalBrutto,
    lohnsteuer: r.lohnsteuer,
    soli: r.soli,
    kirchensteuer: r.kirchensteuer,
    svArbeitnehmer: r.sv.arbeitnehmer,
    svArbeitgeber: r.sv.arbeitgeber,
    pauschsteuer: r.sv.pauschsteuer,
    sv: r.sv,
    netto: r.netto,
    auszahlung: r.auszahlung,
    steuertage: r.steuertage,
    svTage: r.svTage,
    stufe: r.stufe,
    gegenpruefen: r.gegenpruefen,
    hinweise: r.hinweise,
  };
}

/** Mitarbeiter, die im Monat beschäftigt sind, mit den Lohndaten dieses Monats */
export async function beschaeftigteImMonat(year: number, month: number, q: Db | Tx, forUpdate = false): Promise<Employee[]> {
  const { erster, letzter } = monatsgrenzen(year, month);
  const query = q
    .select()
    .from(schema.employees)
    .where(and(lte(schema.employees.eintritt, letzter), or(isNull(schema.employees.austritt), gte(schema.employees.austritt, erster))))
    .orderBy(asc(schema.employees.personalnummer));
  return imMonat(q, await (forUpdate ? query.for("update") : query), year, month);
}

export const ENTWURF_MIT_VERMERK = "Für diesen Monat steht „kein Lohn in OpenBuch“ in den Stammdaten. Den Entwurf löschen oder den Vermerk ändern.";

/** Vermerk „kein Lohn in Haben“, der den Monat betrifft: extern abgerechnet oder ruhend */
export function vermerkImMonat(e: Pick<Employee, "lohnVermerke">, year: number, month: number): LohnVermerk | null {
  const monat = `${year}-${String(month).padStart(2, "0")}`;
  return e.lohnVermerke.find((v) => v.von <= monat && (v.bis === null || monat <= v.bis)) ?? null;
}

export async function payslipsImMonat(year: number, month: number, q: Db | Tx) {
  const rows = await q
    .select({ p: schema.payslips, storno: schema.payslipCancellations })
    .from(schema.payslips)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .where(and(eq(schema.payslips.year, year), eq(schema.payslips.month, month)))
    .orderBy(asc(schema.payslips.createdAt));
  return rows.map((r) => ({ ...r.p, storno: r.storno }));
}

export type PayslipMitStorno = Awaited<ReturnType<typeof payslipsImMonat>>[number];

/** Die nicht stornierte Abrechnung des Mitarbeiters im Monat und die zuletzt stornierte ohne neue Abrechnung */
function stand(payslips: PayslipMitStorno[]) {
  const aktiv = payslips.find((p) => !p.storno) ?? null;
  const ersetzt = new Set(payslips.map((p) => p.replacesId).filter(Boolean));
  const offenStorniert = payslips.filter((p) => p.storno && !ersetzt.has(p.id)).at(-1) ?? null;
  return { aktiv, offenStorniert };
}

/**
 * Übersicht eines Monats: je beschäftigtem Mitarbeiter (und jedem mit Abrechnung im Monat) die Abrechnungen, und wo
 * keine aktive besteht, was die Rechnung jetzt ergäbe oder warum sie nicht geht
 */
export async function monatsuebersicht(year: number, month: number) {
  const [company, employees, payslips, [run]] = await Promise.all([
    loadCompany(),
    beschaeftigteImMonat(year, month, db),
    payslipsImMonat(year, month, db),
    db
      .select()
      .from(schema.payrollRuns)
      .where(and(eq(schema.payrollRuns.year, year), eq(schema.payrollRuns.month, month))),
  ]);
  // Auch wer nicht mehr beschäftigt ist, aber im Monat eine Abrechnung hat
  const ids = new Set([...employees.map((e) => e.id), ...payslips.map((p) => p.employeeId)]);
  const alle =
    ids.size > employees.length
      ? await imMonat(
          db,
          await db
            .select()
            .from(schema.employees)
            .where(inArray(schema.employees.id, [...ids])),
          year,
          month,
        )
      : employees;
  const gebucht = await gebuchteAbrechnungen(payslips.map((p) => p.id));
  const daten = await ladeLohndaten(
    db,
    alle.map((e) => e.id),
  );
  const ueberholteIds = await ueberholte(payslips, alle, company.bundesland, (id) => daten.geaendertAm(id, year, month));
  const zeilen = alle
    .sort((a, b) => a.personalnummer - b.personalnummer)
    .map((e) => {
      const eigene = payslips.filter((p) => p.employeeId === e.id);
      const { aktiv } = stand(eigene);
      const vermerk = vermerkImMonat(e, year, month);
      const vorschau = aktiv || vermerk ? null : company.bundesland ? berechne(e, year, month, company.bundesland) : null;
      return {
        employee: { id: e.id, personalnummer: e.personalnummer, name: `${e.vorname} ${e.nachname}`, art: e.art },
        payslips: eigene.map((p) => ({
          ...p,
          pdf: undefined,
          fehlend: fehlendeAngaben(p.mitarbeiter),
          veraltet: !p.lockedAt && veraltet(p, e),
          ueberholt: ueberholteIds.has(p.id),
          gebucht: gebucht.has(p.id),
        })),
        vermerk: vermerk?.grund ?? null,
        vorschau:
          vorschau &&
          (vorschau.ok
            ? { ok: true as const, netto: vorschau.netto, brutto: vorschau.brutto }
            : { ok: false as const, grund: vorschau.grund, meldung: vorschau.meldung }),
      };
    });
  return { year, month, name: monatsname(year, month), zahltag: run?.zahltag ?? null, bundesland: company.bundesland, zeilen };
}

/** Stammdaten seit dem Entwurf geändert: der Entwurf ist neu zu rechnen, bevor er festgeschrieben wird */
export function veraltet(p: Pick<Payslip, "mitarbeiter">, e: Employee): boolean {
  // jsonb ordnet die Schlüssel neu; verglichen wird der Inhalt
  return !isDeepStrictEqual(p.mitarbeiter, payslipMitarbeiter(e));
}

/**
 * Der Entwurf hat die Werte, die die Rechnung jetzt mit seinem Entgelt ergibt. Das Bundesland der Firma (Kirchensteuer,
 * Pflegeversicherung in Sachsen) steht nicht in der Abrechnung; ändert es sich nach dem Entwurf, fiele das sonst nicht auf.
 */
function wieGerechnet(p: Payslip, r: Extract<ReturnType<typeof berechne>, { ok: true }>): boolean {
  return Object.entries(werte(r)).every(([k, v]) => isDeepStrictEqual(p[k as keyof Payslip], v));
}

const andereBetraege = (p: Payslip, r: ReturnType<typeof berechne>) =>
  r.ok && (r.auszahlung !== p.auszahlung || r.lohnsteuer !== p.lohnsteuer || r.sv.arbeitgeber !== p.svArbeitgeber);

/**
 * Festgeschriebene Abrechnungen, die heute andere Beträge ergäben: Die Lohndaten des Monats sind nach dem Festschreiben
 * geändert, oder ein vorläufiger Jahreswert ist endgültig. Entgelt und Einmalzahlung des Monats bleiben.
 */
async function ueberholte(
  payslips: PayslipMitStorno[],
  employees: Employee[],
  land: Bundesland | null,
  geaendertAm: (employeeId: string) => Date | null,
): Promise<Set<string>> {
  const ids = new Set<string>();
  if (!land) return ids;
  for (const p of payslips) {
    const e = employees.find((x) => x.id === p.employeeId);
    if (!e || !p.lockedAt || p.storno) continue;
    const angaben = await monatsangaben(db, p, e).catch((error: unknown) => {
      if (error instanceof LohnError) return null;
      throw error;
    });
    if (!angaben) continue;
    const datenNeu = (geaendertAm(p.employeeId) ?? p.lockedAt) > p.lockedAt;
    const mitWertenVonHeute = berechneStand(p.mitarbeiter, p.year, p.month, land, angaben);
    const werteNeu = mitWertenVonHeute.ok && !isDeepStrictEqual(mitWertenVonHeute.sv.werte, p.sv.werte);
    if ((datenNeu && andereBetraege(p, berechne(e, p.year, p.month, land, angaben))) || (werteNeu && andereBetraege(p, mitWertenVonHeute))) ids.add(p.id);
  }
  return ids;
}

/** Was eine Abrechnung nur für ihren Monat festhält, mit dem Stand des Jahres von heute */
async function monatsangaben(q: Db | Tx, p: Payslip, e: Employee): Promise<Monatsangaben> {
  return {
    entgelt: laufendesEntgelt(p),
    ueberschreitung: await ueberschreitung(q, p.employeeId, p.year, p.month, p.sv.ueberschreitung?.grund),
    einmalzahlung: await einmalzahlungFuer(q, e, p.year, p.month, einmalzahlungVon(p)),
  };
}

const einmalzahlungFuer = async (q: Db | Tx, e: Employee, year: number, month: number, einmal: Einmalzahlung | null) =>
  einmal ? mitJahresstand(q, e, year, month, einmal, (monat) => vermerkImMonat(e, year, monat)) : undefined;

/** Lohnlauf des Monats; legt ihn an oder setzt einen geänderten Zahltag */
async function lohnlauf(tx: Tx, year: number, month: number, zahltag: string): Promise<string> {
  const [run] = await tx
    .select()
    .from(schema.payrollRuns)
    .where(and(eq(schema.payrollRuns.year, year), eq(schema.payrollRuns.month, month)))
    .for("update");
  if (run) {
    if (run.zahltag !== zahltag) await tx.update(schema.payrollRuns).set({ zahltag }).where(eq(schema.payrollRuns.id, run.id));
    return run.id;
  }
  const [neu] = await tx.insert(schema.payrollRuns).values({ year, month, zahltag }).returning({ id: schema.payrollRuns.id });
  return neu!.id;
}

/**
 * Rechnet den Monat für alle Beschäftigten ohne aktive Abrechnung und legt Entwürfe an. Wer laut Vermerk ruht oder extern
 * abgerechnet wird, bekommt keinen; wer sich nicht rechnen lässt, steht mit dem Grund in `fehler`.
 */
export async function abrechnen(actor: string, input: z.input<typeof abrechnenSchema>) {
  const { year, month, zahltag } = abrechnenSchema.parse(input);
  return withActor(actor, async (tx) => {
    // Zuerst die Zeilen sperren, dann schreiben (Reihenfolge der Sperren, docs/architektur-ablauf.md)
    const employees = await beschaeftigteImMonat(year, month, tx, true);
    const land = await bundesland(tx);
    const payslips = await payslipsImMonat(year, month, tx);
    const runId = await lohnlauf(tx, year, month, zahltag);
    // Ein geänderter Zahltag gilt auch für die Entwürfe des Monats; festgeschriebene behalten ihren
    await tx
      .update(schema.payslips)
      .set({ zahltag, updatedAt: new Date() })
      .where(
        and(eq(schema.payslips.year, year), eq(schema.payslips.month, month), isNull(schema.payslips.lockedAt), sql`${schema.payslips.zahltag} <> ${zahltag}`),
      );
    const fehler: { name: string; meldung: string }[] = [];
    let angelegt = 0;
    for (const e of employees) {
      const { aktiv, offenStorniert } = stand(payslips.filter((p) => p.employeeId === e.id));
      if (aktiv || vermerkImMonat(e, year, month)) continue;
      const r = berechne(e, year, month, land);
      if (!r.ok) {
        fehler.push({ name: `${e.vorname} ${e.nachname}`, meldung: r.meldung });
        continue;
      }
      await tx.insert(schema.payslips).values({ runId, employeeId: e.id, year, month, zahltag, replacesId: offenStorniert?.id ?? null, ...werte(r) });
      angelegt += 1;
    }
    return { angelegt, fehler };
  });
}

/** Entwurf sperren; ein festgeschriebener ist nicht zu ändern */
async function entwurfZumAendern(tx: Tx, id: string): Promise<{ p: Payslip; e: Employee }> {
  const [p] = await tx.select().from(schema.payslips).where(eq(schema.payslips.id, id)).for("update");
  if (!p) throw new LohnError("Die Abrechnung gibt es nicht.");
  if (p.lockedAt) throw new LohnError("Die Abrechnung ist festgeschrieben; korrigieren geht nur mit Storno.");
  return { p, e: await mitarbeiterDesMonats(tx, p) };
}

/** Mitarbeiter einer Abrechnung, gesperrt, mit den Lohndaten ihres Monats */
async function mitarbeiterDesMonats(tx: Tx, p: Payslip): Promise<Employee> {
  const rows = await tx.select().from(schema.employees).where(eq(schema.employees.id, p.employeeId)).for("update");
  return (await imMonat(tx, rows, p.year, p.month))[0]!;
}

/** Rechnet einen Entwurf mit den aktuellen Stammdaten neu, auf Wunsch mit anderem Entgelt oder einer Einmalzahlung für diesen Monat */
export async function entwurfNeuBerechnen(actor: string, input: z.input<typeof entwurfSchema>): Promise<void> {
  const { id, entgelt, grund, einmalzahlung } = entwurfSchema.parse(input);
  await withActor(actor, async (tx) => {
    const { p, e } = await entwurfZumAendern(tx, id);
    const r = berechne(e, p.year, p.month, await bundesland(tx), {
      entgelt: entgelt ?? undefined,
      ueberschreitung: await ueberschreitung(tx, e.id, p.year, p.month, grund),
      einmalzahlung: await einmalzahlungFuer(tx, e, p.year, p.month, einmalzahlung),
    });
    if (!r.ok) throw new LohnError(r.meldung);
    await tx
      .update(schema.payslips)
      .set({ ...werte(r), updatedAt: new Date() })
      .where(eq(schema.payslips.id, id));
  });
}

export async function entwurfLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, async (tx) => {
    await entwurfZumAendern(tx, id);
    await tx.delete(schema.payslips).where(eq(schema.payslips.id, id));
  });
}

/**
 * Schreibt einen Entwurf fest: mit PDF, danach gesperrt und versiegelt (Trigger aus 0127), und bucht ihn. Abgelehnt, wenn
 * Angaben für die Entgeltbescheinigung fehlen, die Stammdaten seit dem Entwurf geändert sind, Stufe C nicht als
 * gegengeprüft bestätigt ist oder sich die Abrechnung nicht buchen lässt.
 */
export async function festschreiben(actor: string, input: z.input<typeof festschreibenSchema>, heute: string): Promise<void> {
  const { id, gegengeprueft } = festschreibenSchema.parse(input);
  await withActor(actor, async (tx) => {
    const { p, e } = await entwurfZumAendern(tx, id);
    if (vermerkImMonat(e, p.year, p.month)) throw new LohnError(ENTWURF_MIT_VERMERK);
    if (veraltet(p, e)) throw new LohnError("Die Stammdaten haben sich seit dem Entwurf geändert. Den Entwurf neu berechnen und prüfen.");
    const r = berechne(e, p.year, p.month, await bundesland(tx), await monatsangaben(tx, p, e));
    if (!r.ok) throw new LohnError(r.meldung);
    if (!wieGerechnet(p, r)) {
      throw new LohnError(
        "Mit den Daten von heute (etwa dem Bundesland der Firma oder den Monaten davor) ergibt sich ein anderes Ergebnis. Den Entwurf neu berechnen und prüfen.",
      );
    }
    const fehlt = fehlendeAngaben(p.mitarbeiter);
    if (fehlt.length > 0) throw new LohnError(`Für die Entgeltbescheinigung fehlt: ${fehlt.join(", ")}.`);
    if (p.gegenpruefen && !gegengeprueft) {
      throw new LohnError("Abrechnungen mit Sozialversicherung erst festschreiben, wenn sie gegen ein Lohnprogramm oder die Steuerberatung gegengeprüft sind.");
    }
    const pdf = await abrechnungPdf({ ...p, gegengeprueft }, { entwurf: false, heute, q: tx });
    await tx
      .update(schema.payslips)
      .set({ sha256: await storeGeneratedPdf(tx, pdf), gegengeprueft, lockedAt: new Date(), updatedAt: new Date() })
      .where(eq(schema.payslips.id, id));
    await bucheAbrechnung(tx, p);
  });
}

/**
 * Storniert eine festgeschriebene Abrechnung und legt, wenn sich der Monat mit den aktuellen Stammdaten rechnen lässt,
 * gleich den Entwurf der neuen Abrechnung an. Gibt dessen id zurück, sonst null mit dem Grund.
 */
export async function stornieren(
  actor: string,
  input: z.input<typeof stornoSchema>,
  heute: string,
): Promise<{ entwurf: string | null; meldung: string | null }> {
  const { id, grund } = stornoSchema.parse(input);
  return withActor(actor, async (tx) => {
    const [p] = await tx.select().from(schema.payslips).where(eq(schema.payslips.id, id)).for("update");
    if (!p) throw new LohnError("Die Abrechnung gibt es nicht.");
    if (!p.lockedAt) throw new LohnError("Ein Entwurf wird nicht storniert, sondern gelöscht oder neu berechnet.");
    const e = await mitarbeiterDesMonats(tx, p);
    const [schon] = await tx.select().from(schema.payslipCancellations).where(eq(schema.payslipCancellations.payslipId, id));
    if (schon) throw new LohnError("Die Abrechnung ist schon storniert.");
    const land = await bundesland(tx);
    await tx.insert(schema.payslipCancellations).values({ payslipId: id, date: heute, reason: grund });
    await bucheStorno(tx, p, heute);
    const r = await neuGerechnet(tx, p, e, land);
    if (!r.ok) return { entwurf: null, meldung: r.meldung };
    const [neu] = await tx
      .insert(schema.payslips)
      .values({ runId: p.runId, employeeId: p.employeeId, year: p.year, month: p.month, zahltag: p.zahltag, replacesId: p.id, ...werte(r) })
      .returning({ id: schema.payslips.id });
    return { entwurf: neu!.id, meldung: null };
  });
}

/** Die stornierte Abrechnung mit den Daten von heute; ihre Einmalzahlung steht nirgends sonst und ginge verloren */
async function neuGerechnet(tx: Tx, p: Payslip, e: Employee, land: Bundesland): Promise<ReturnType<typeof berechne> | { ok: false; meldung: string }> {
  try {
    return berechne(e, p.year, p.month, land, { einmalzahlung: await einmalzahlungFuer(tx, e, p.year, p.month, einmalzahlungVon(p)) });
  } catch (error) {
    if (error instanceof LohnError) return { ok: false, meldung: error.message };
    throw error;
  }
}

/** Festgeschriebene Abrechnungen eines Mitarbeiters im Jahr, mit Storno, nach Monat */
export async function abrechnungenDesJahres(employeeId: string, year: number, q: Db | Tx = db) {
  const rows = await q
    .select({ p: schema.payslips, storno: schema.payslipCancellations })
    .from(schema.payslips)
    .leftJoin(schema.payslipCancellations, eq(schema.payslipCancellations.payslipId, schema.payslips.id))
    .where(and(eq(schema.payslips.employeeId, employeeId), eq(schema.payslips.year, year), sql`${schema.payslips.lockedAt} is not null`))
    .orderBy(asc(schema.payslips.month), asc(schema.payslips.createdAt));
  return rows.map((r) => ({ ...r.p, storno: r.storno }));
}

export async function getPayslip(id: string, q: Db | Tx = db): Promise<Payslip | null> {
  const [row] = await q.select().from(schema.payslips).where(eq(schema.payslips.id, id));
  return row ?? null;
}
