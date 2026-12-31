import {
  addDays,
  currentMonth,
  freigestellt,
  inCents,
  KONFESSIONEN,
  type Konfession,
  monatsgrenzen,
  monatsname,
  SteuernummerError,
  toElsterSteuernummer,
} from "@haben/core";
import { buildElstamXml, type ElstamAuftrag, type ElstamKopf, type ElstamListe, elstamSimulation, parseAenderungsliste } from "@haben/elster";
import { and, asc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { type ElstamAngaben, elstamErgebnisse, elstamListen, elstamVorgaenge, type ElstamWerte } from "../../db/openbuch/lohn-steuer.ts";
import type { LohnWerte } from "../../db/openbuch/lohn.ts";
import { PRODUKT_VERSION } from "../elster/index.ts";
import { getEmployee, listEmployees, LohnError } from "./employees.ts";
import { nachElstam } from "./sonderfaelle.ts";
import { type Employee, speichereLohndaten } from "./lohndaten.ts";
import { lohnsteuerFirma } from "./lohnbetrieb.ts";
import { entwuerfeNeuRechnen } from "./payroll.ts";

/*
 * Elektronische Lohnsteuerabzugsmerkmale (§ 39e EStG, docs/lohn-elstam.md). Angemeldet, abgerufen und abgemeldet wird über ERiC
 * (elstam-eric.ts) oder in Mein ELSTER: Dann zeigt OpenBuch, was dort einzutragen ist. Hier steht, was wann geschah, und die
 * abgerufenen Merkmale gehen ab ihrem Beginn in die Lohndaten. Der Testlauf schickt die amtliche Nachricht nur an die Simulation.
 */

const cents = (label: string) =>
  inCents(
    z
      .number({ error: `${label} fehlt` })
      .int()
      .min(0, `${label} darf nicht negativ sein`)
      .max(10_000_000_00),
  );
const monat = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Wähle den Monat");
const tag = z.iso.date("Wähle den Tag");

export const elstamWerteSchema = z
  .object({
    steuerklasse: z.number().int().min(1, "Steuerklasse I bis VI").max(6, "Steuerklasse I bis VI"),
    faktor: z.number().int().min(1, "Faktor größer 0").max(1000, "Faktor höchstens 1,000").default(1000),
    kinderfreibetraege: z.number().int().min(0).max(20_000).multipleOf(500, "Kinderfreibeträge in Schritten von 0,5").default(0),
    konfession: z
      .enum(Object.keys(KONFESSIONEN) as [Konfession, ...Konfession[]])
      .nullable()
      .default(null),
    freibetrag: cents("Freibetrag").default(0),
    freibetragJahr: cents("Freibetrag im Jahr").default(0),
    hinzurechnung: cents("Hinzurechnungsbetrag").default(0),
    hinzurechnungJahr: cents("Hinzurechnungsbetrag im Jahr").default(0),
    pkvBasisbeitrag: cents("Basisbeitrag").optional(),
    pkvBeitragKv: cents("Beitrag zur Krankenversicherung").optional(),
    pkvBeitragPv: cents("Beitrag zur Pflegeversicherung").optional(),
  })
  .refine((w) => w.steuerklasse === 4 || w.faktor === 1000, { message: "Einen Faktor gibt es nur in Steuerklasse IV", path: ["faktor"] })
  .refine((w) => w.faktor === 1000 || (w.freibetrag === 0 && w.hinzurechnung === 0), {
    message: "Mit einem Faktor gibt es keinen Freibetrag; er steckt im Faktor (§ 39f Abs. 1 Satz 3 EStG)",
    path: ["freibetrag"],
  })
  .refine((w) => w.steuerklasse < 5 || w.kinderfreibetraege === 0, {
    message: "Kinderfreibeträge gibt es nur in den Steuerklassen I bis IV (§ 38b Abs. 2 EStG)",
    path: ["kinderfreibetraege"],
  })
  .refine((w) => w.freibetrag === 0 || w.freibetragJahr > 0, {
    message: "Der Jahresbetrag fehlt; die Lohnsteuerbescheinigung braucht ihn",
    path: ["freibetragJahr"],
  })
  .refine((w) => w.hinzurechnung === 0 || w.hinzurechnungJahr > 0, {
    message: "Der Jahresbetrag fehlt; die Lohnsteuerbescheinigung braucht ihn",
    path: ["hinzurechnungJahr"],
  });

const vorgang = { employeeId: z.uuid(), datum: tag };
export const elstamVorgangSchema = z.discriminatedUnion("art", [
  z.object({ ...vorgang, art: z.literal("anmeldung"), gueltigAb: tag, hauptarbeitgeber: z.boolean(), freibetrag: cents("Freibetrag").default(0) }),
  z.object({ ...vorgang, art: z.literal("abruf"), gueltigAb: monat, werte: elstamWerteSchema }),
  z.object({ ...vorgang, art: z.literal("abmeldung"), gueltigAb: tag }),
]);
export const elstamMonatSchema = z.object({ monat, datum: tag });
export const elstamTestlaufSchema = z.object({ employeeId: z.uuid(), art: z.enum(["anmeldung", "abmeldung"]), hauptarbeitgeber: z.boolean() });

type Vorgang = typeof elstamVorgaenge.$inferSelect;

export type ElstamStatus = "nicht-noetig" | "ohne-id" | "offen" | "angemeldet" | "abzumelden" | "abgemeldet";

/** Lohn nach den Merkmalen; bei pauschaler Besteuerung und Freistellung (Bescheinigung auf Papier) braucht es keine */
const brauchtElstam = (e: Employee): boolean => nachElstam(e) && !(e.ausland && freigestellt(e));

function status(e: Employee, vorgaenge: readonly Vorgang[], heute: string): ElstamStatus {
  const letzte = vorgaenge.findLast((v) => v.art === "anmeldung" || v.art === "abmeldung");
  if (letzte?.art === "abmeldung") return "abgemeldet";
  if (letzte) return (e.austritt !== null && e.austritt < heute) || !brauchtElstam(e) ? "abzumelden" : "angemeldet";
  if (!brauchtElstam(e) || (e.austritt !== null && e.austritt < heute)) return "nicht-noetig";
  return e.steuerId ? "offen" : "ohne-id";
}

export const vorgaengeVon = (q: Db | Tx) => q.select().from(elstamVorgaenge).orderBy(asc(elstamVorgaenge.datum), asc(elstamVorgaenge.createdAt));

/**
 * Sechs Wochen nach dem Referenzdatum: Meldet sich der Hauptarbeitgeber später an, gelten die Merkmale erst ab dem Tag der Anmeldung
 * (ELStAM-FAQ der Finanzverwaltung für Arbeitgeber)
 */
const anmeldefrist = (eintritt: string) => addDays(eintritt, 42);

/** Alle Personen mit Stand und Verlauf, dazu ob der laufende Monat abgefragt ist */
export async function elstamUebersicht(heute: string) {
  const [employees, vorgaenge, company] = await Promise.all([listEmployees(), vorgaengeVon(db), lohnsteuerFirma()]);
  const { year, month } = currentMonth();
  const personen = employees.map((e) => {
    const eigene = vorgaenge.filter((v) => v.employeeId === e.id);
    return {
      id: e.id,
      name: `${e.vorname} ${e.nachname}`,
      personalnummer: e.personalnummer,
      steuerId: e.steuerId,
      geburtsdatum: e.geburtsdatum,
      eintritt: e.eintritt,
      austritt: e.austritt,
      privat: e.krankenversicherung === "privat",
      werte: elstamWerteVon(e),
      status: status(e, eigene, heute),
      frist: anmeldefrist(e.eintritt),
      verlauf: eigene.toReversed(),
    };
  });
  const monate = vorgaenge.filter((v) => v.art === "monatsabfrage").map((v) => ({ id: v.id, monat: v.gueltigAb.slice(0, 7), datum: v.datum }));
  return { heute, laufend: `${year}-${String(month).padStart(2, "0")}`, steuernummer: company.steuernummer, personen, monate: monate.toReversed() };
}
export type ElstamPersonStand = Awaited<ReturnType<typeof elstamUebersicht>>["personen"][number];

export const elstamWerteVon = (e: Employee): ElstamWerte => ({
  steuerklasse: e.steuerklasse,
  faktor: e.faktor,
  kinderfreibetraege: e.kinderfreibetraege,
  konfession: e.konfession,
  freibetrag: e.freibetrag,
  freibetragJahr: e.freibetragJahr,
  hinzurechnung: e.hinzurechnung,
  hinzurechnungJahr: e.hinzurechnungJahr,
  ...(e.krankenversicherung === "privat" ? { pkvBasisbeitrag: e.pkvBasisbeitrag, pkvBeitragKv: e.pkvBeitragKv, pkvBeitragPv: e.pkvBeitragPv } : {}),
});

type Meldung = { gueltigAb: string } & ({ art: "anmeldung"; hauptarbeitgeber: boolean; freibetrag: number } | { art: "abmeldung" });

/** Passt die An- oder Abmeldung zum Stand der Person? Von Hand vermerkt oder vor dem Senden über ERiC */
export function pruefeMeldung(e: { steuerId: string; eintritt: string }, vorgaenge: readonly Vorgang[], m: Meldung): void {
  const bisher = vorgaenge.findLast((x) => x.art === "anmeldung" || x.art === "abmeldung");
  if (m.art === "anmeldung") {
    if (!e.steuerId) throw new LohnError("Ohne Steuer-ID lässt sich niemand anmelden. Trag sie zuerst in den Stammdaten ein.");
    if (bisher?.art === "anmeldung") throw new LohnError("Die Person ist schon angemeldet. Trag zuerst die Abmeldung ein.");
    if (m.gueltigAb < e.eintritt) throw new LohnError("Das Referenzdatum liegt vor dem Eintritt.");
    if (m.freibetrag > 0 && m.hauptarbeitgeber) throw new LohnError("Einen Freibetrag ruft nur der Nebenarbeitgeber ab.");
    return;
  }
  if (bisher?.art !== "anmeldung") throw new LohnError("Die Person ist nicht angemeldet.");
  if (m.gueltigAb < bisher.gueltigAb) throw new LohnError("Die Abmeldung liegt vor dem Referenzdatum der Anmeldung.");
}

export const meldungAngaben = (m: Meldung): ElstamAngaben =>
  m.art === "anmeldung" ? { hauptarbeitgeber: m.hauptarbeitgeber, ...(m.freibetrag > 0 ? { freibetrag: m.freibetrag } : {}) } : {};

/** Trägt abgerufene Merkmale ab einem Monat (JJJJ-MM) ein und rechnet Entwürfe ab dann neu */
export async function merkmaleEintragen(
  tx: Tx,
  e: typeof schema.employees.$inferSelect,
  { datum, ab: monat, werte, liste }: { datum: string; ab: string; werte: ElstamWerte; liste?: string },
): Promise<void> {
  const ab = `${monat}-01`;
  await tx.insert(elstamVorgaenge).values({ employeeId: e.id, art: "abruf", datum, gueltigAb: ab, angaben: { werte, ...(liste ? { liste } : {}) } });
  // Mit abgerufenen Merkmalen braucht es kein Ersatzverfahren mehr (§ 39c Abs. 1 EStG)
  const heutige = await speichereLohndaten(tx, e, { ...werte, ohneSteuerId: "" } as Partial<LohnWerte>, ab, { absolut: true });
  const { steuerklasse, faktor, kinderfreibetraege, konfession, pkvBasisbeitrag } = heutige;
  await tx
    .update(schema.employees)
    .set({ steuerklasse, faktor, kinderfreibetraege, konfession, pkvBasisbeitrag, updatedAt: new Date() })
    .where(eq(schema.employees.id, e.id));
  await entwuerfeNeuRechnen(tx, e.id, ab);
}

/** Hält eine An- oder Abmeldung oder einen Abruf fest; die abgerufenen Merkmale gelten ab ihrem Monat in den Lohndaten */
export async function elstamEintragen(actor: string, input: z.input<typeof elstamVorgangSchema>, heute: string): Promise<void> {
  const v = elstamVorgangSchema.parse(input);
  if (v.datum > heute) throw new LohnError("Der Tag in Mein ELSTER liegt in der Zukunft.");
  await withActor(actor, async (tx) => {
    const [e] = await tx.select().from(schema.employees).where(eq(schema.employees.id, v.employeeId)).for("update");
    if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    if (v.art === "abruf") {
      await merkmaleEintragen(tx, e, { datum: v.datum, ab: v.gueltigAb, werte: v.werte as ElstamWerte });
      return;
    }
    pruefeMeldung(
      e,
      (await vorgaengeVon(tx)).filter((x) => x.employeeId === e.id),
      v,
    );
    await tx.insert(elstamVorgaenge).values({ employeeId: e.id, art: v.art, datum: v.datum, gueltigAb: v.gueltigAb, angaben: meldungAngaben(v) });
  });
}

/** Die Änderungen eines Monats sind in Mein ELSTER abgefragt, auch wenn es keine gab (§ 39e Abs. 5 Satz 3 EStG) */
export async function elstamMonatVermerken(actor: string, input: z.input<typeof elstamMonatSchema>, heute: string): Promise<void> {
  const v = elstamMonatSchema.parse(input);
  if (v.datum > heute) throw new LohnError("Der Tag in Mein ELSTER liegt in der Zukunft.");
  if (v.datum < `${v.monat}-01`) throw new LohnError("Die Änderungen eines Monats gibt es frühestens ab dessen Beginn.");
  await withActor(actor, (tx) =>
    tx
      .insert(elstamVorgaenge)
      .values({ employeeId: null, art: "monatsabfrage", datum: v.datum, gueltigAb: `${v.monat}-01`, angaben: {} })
      .onConflictDoNothing(),
  );
}

/** Entfernt einen irrtümlichen Eintrag; er bleibt im Änderungsprotokoll. Übernommene Merkmale ändert man in den Lohndaten */
export async function elstamVorgangLoeschen(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(elstamVorgaenge).where(eq(elstamVorgaenge.id, id)));
}

/** Baut die amtliche Nachricht mit Testmerker und lässt die Simulation antworten; gespeichert und gesendet wird nichts */
export async function elstamTestlauf(input: z.input<typeof elstamTestlaufSchema>): Promise<{ xml: string; liste: ElstamListe }> {
  const { employeeId, art, hauptarbeitgeber } = elstamTestlaufSchema.parse(input);
  const [e, vorgaenge] = await Promise.all([getEmployee(employeeId), vorgaengeVon(db)]);
  if (!e) throw new LohnError("Den Mitarbeiter gibt es nicht.");
  if (!e.steuerId) throw new LohnError("Für die Nachricht fehlt die Steuer-ID.");
  const anmeldung = vorgaenge.findLast((v) => v.employeeId === e.id && v.art === "anmeldung");
  const person = { idnr: e.steuerId, geburtsdatum: e.geburtsdatum, refDatum: anmeldung?.gueltigAb ?? e.eintritt };
  if (art === "abmeldung" && !e.austritt) throw new LohnError("Für die Abmeldung fehlt der letzte Tag der Beschäftigung.");
  const auftrag: ElstamAuftrag =
    art === "anmeldung" ? { ...person, art, beschaeftigungsbeginn: e.eintritt, hauptarbeitgeber } : { ...person, art, ende: e.austritt! };
  const xml = buildElstamXml(await elstamKopf(), auftrag);
  return { xml, liste: parseAenderungsliste(elstamSimulation(xml)) };
}

/** Absender der Nachrichten an die ELStAM: die Betriebsstätte, bei der die Lohnsteuer angemeldet wird */
export async function elstamKopf(): Promise<ElstamKopf> {
  const company = await lohnsteuerFirma();
  if (!company.bundesland) throw new LohnError("In den Firmendaten fehlt das Bundesland.");
  try {
    return {
      steuernummer13: toElsterSteuernummer(company.steuernummer, company.bundesland),
      datenlieferant: `${company.name}, ${company.strasse}, ${company.plz} ${company.ort}`,
      produktVersion: PRODUKT_VERSION,
    };
  } catch (error) {
    if (error instanceof SteuernummerError) throw new LohnError(`Steuernummer: ${error.message}`);
    throw error;
  }
}

export interface ElstamPunkt {
  employeeId: string | null;
  text: string;
}

/** Was vor dem Festschreiben eines Monats bei den ELStAM offen ist; nur für Personen, die nach ihnen versteuert werden */
export async function elstamPunkte(employees: readonly Employee[], year: number, month: number): Promise<ElstamPunkt[]> {
  const betroffen = employees.filter(brauchtElstam);
  if (betroffen.length === 0) return [];
  const erster = monatsgrenzen(year, month).erster;
  const vorgaenge = await db.select().from(elstamVorgaenge);
  const angemeldet = (id: string) => vorgaenge.some((v) => v.employeeId === id && v.art === "anmeldung");
  const [abgefragt] = await db
    .select({ id: elstamVorgaenge.id })
    .from(elstamVorgaenge)
    .where(and(isNull(elstamVorgaenge.employeeId), eq(elstamVorgaenge.gueltigAb, erster)));
  const wartend = new Set(
    (
      await db
        .select({ id: elstamErgebnisse.employeeId })
        .from(elstamErgebnisse)
        .innerJoin(elstamListen, eq(elstamListen.id, elstamErgebnisse.listeId))
        .where(and(eq(elstamListen.test, false), isNull(elstamErgebnisse.erledigtAm)))
    ).map((r) => r.id),
  );
  return [
    ...(abgefragt ? [] : [{ employeeId: null, text: `Die geänderten Steuermerkmale (ELStAM) für ${monatsname(year, month)} sind noch nicht abgefragt.` }]),
    ...betroffen.filter((e) => e.steuerId && !angemeldet(e.id)).map((e) => ({ employeeId: e.id, text: "Die Anmeldung bei den ELStAM ist nicht vermerkt." })),
    ...betroffen.filter((e) => wartend.has(e.id)).map((e) => ({ employeeId: e.id, text: "Abgeholte Steuermerkmale (ELStAM) sind noch nicht übernommen." })),
  ];
}
