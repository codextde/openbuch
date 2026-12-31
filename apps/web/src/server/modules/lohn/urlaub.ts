import {
  type Cents,
  inCents,
  kalenderjahr,
  monatsgrenzen,
  monatsname,
  ohneArbeit,
  type Urlaubsjahr,
  urlaubskonto,
  tageText as tage,
  tageVon,
} from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, schema, type Tx } from "../../db/index.ts";
import { urlaubBuchungen } from "../../db/openbuch/abwesenheiten.ts";
import { ladeUrlaubsdaten, type Urlaubsdaten } from "./abwesenheit-daten.ts";
import { saveLohnangabe } from "./bezuege-speichern.ts";
import { stundensatzVon } from "./bezuege.ts";
import { LohnError } from "./employees.ts";
import { type Employee, type EmployeeRow, imMonat } from "./lohndaten.ts";

/* Urlaubskonto: Buchungen darauf, Stand für die Abrechnung und Auszahlung beim Austritt (docs/lohn-abwesenheiten.md) */

const zehntel = z.number().int().min(-3650).max(3650);

export const urlaubBuchungSchema = z
  .object({
    employeeId: z.uuid(),
    jahr: z.number().int().min(2000).max(2100),
    art: z.enum(["anfangsbestand", "korrektur", "hinweis"]),
    /** Zehnteltage, bei einem Hinweis 0 */
    tage: zehntel.default(0),
    datum: z.iso.date("Das Datum fehlt."),
    notiz: z.string().trim().max(200).default(""),
  })
  .refine((b) => (b.art === "hinweis") === (b.tage === 0), "Trag die Tage ein.")
  .refine((b) => b.art !== "anfangsbestand" || b.tage > 0, "Der Resturlaub kann nicht negativ sein.")
  .refine((b) => b.art !== "korrektur" || b.notiz !== "", "Nenn den Grund der Korrektur.")
  // Später gemahnt heißt zu spät: Der Urlaub muss im Jahr noch zu nehmen sein (BAG 9 AZR 423/16)
  .refine((b) => b.art !== "hinweis" || kalenderjahr(b.datum) === b.jahr, "Der Hinweis gilt nur für das Jahr, in dem du ihn gibst.");

export async function saveUrlaubBuchung(actor: string, input: z.input<typeof urlaubBuchungSchema>): Promise<void> {
  const b = urlaubBuchungSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [person] = await tx.select({ eintritt: schema.employees.eintritt }).from(schema.employees).where(eq(schema.employees.id, b.employeeId)).for("update");
    if (!person) throw new LohnError("Den Mitarbeiter gibt es nicht.");
    if (b.jahr < kalenderjahr(person.eintritt)) throw new LohnError("In diesem Jahr war die Person noch nicht beschäftigt.");
    const u = urlaubBuchungen;
    if (b.art !== "korrektur") await tx.delete(u).where(and(eq(u.employeeId, b.employeeId), eq(u.jahr, b.jahr), eq(u.art, b.art)));
    await tx.insert(u).values(b);
  });
}

export async function loescheUrlaubBuchung(actor: string, { id, employeeId }: { id: string; employeeId: string }): Promise<void> {
  await withActor(actor, async (tx) => {
    const u = urlaubBuchungen;
    const [zeile] = await tx
      .select()
      .from(u)
      .where(and(eq(u.id, id), eq(u.employeeId, employeeId)))
      .for("update");
    if (!zeile) throw new LohnError("Diesen Eintrag gibt es nicht mehr.");
    if (zeile.lohnangabeId) throw new LohnError("Die Auszahlung steckt in den Bezügen der Person. Lösch sie dort, dann stimmt auch das Urlaubskonto wieder.");
    await tx.delete(u).where(eq(u.id, id));
  });
}

/** Stand am Monatsende für die Abrechnung; null, wenn niemand das Urlaubskonto führt */
export async function urlaubImMonat(q: Db | Tx, person: EmployeeRow, jahr: number, monat: number): Promise<Urlaubsjahr | null> {
  const daten = (await ladeUrlaubsdaten(q, [person], jahr)).get(person.id);
  const gefuehrt = daten && (daten.buchungen.length > 0 || daten.vortragJahr !== null || daten.abwesenheiten.some((a) => a.art === "urlaub"));
  if (!gefuehrt) return null;
  const { letzter } = monatsgrenzen(jahr, monat);
  const stichtag = person.austritt && person.austritt < letzter ? person.austritt : letzter;
  return urlaubskonto(daten.eingabe, stichtag, jahr).find((z) => z.jahr === jahr) ?? null;
}

/** „Anspruch 30, aus dem Vorjahr 3, genommen 12,5, Rest 20,5 Tage“ */
export function urlaubText(z: Urlaubsjahr): string {
  return [
    `Anspruch ${tage(z.anspruch + z.korrektur)}`,
    ...(z.uebertrag ? [`aus dem Vorjahr ${tage(z.uebertrag)}`] : []),
    `genommen ${tage(z.genommen)}`,
    ...(z.ausgezahlt ? [`ausgezahlt ${tage(z.ausgezahlt)}`] : []),
    ...(z.verfallen ? [`verfallen ${tage(z.verfallen)}`] : []),
    `Rest ${tage(z.rest)} Tage`,
  ].join(", ");
}

// ------------------------------------------------------------------ Auszahlung beim Austritt

/**
 * Entgelt für einen Urlaubstag: der Durchschnitt der letzten 13 Wochen (§ 11 Abs. 1 BUrlG), also drei Monatsgehälter durch die
 * Arbeitstage in 13 Wochen, beim Stundenlohn die Stunden eines Arbeitstags. Laufende Zulagen und Provisionen kommen dazu.
 */
export function tagesentgelt(e: Pick<Employee, "monatsgehalt" | "stundenlohn" | "arbeitszeit">): Cents | null {
  const wochentage = e.arbeitszeit.filter((n) => n > 0).length;
  if (wochentage === 0) return null;
  const wochenstunden = e.arbeitszeit.reduce((s, n) => s + n, 0);
  const satz = e.stundenlohn === null ? null : stundensatzVon(e);
  return satz === null ? Math.round((e.monatsgehalt * 3) / (13 * wochentage)) : Math.round((satz * wochenstunden) / (100 * wochentage));
}

export interface Abgeltung {
  /** Resttage am letzten Tag der Beschäftigung, in Zehnteln */
  tage: number;
  jeTag: Cents | null;
  /** Monat des Austritts, JJJJ-MM */
  monat: string;
}

/** Was beim Austritt auszuzahlen ist (§ 7 Abs. 4 BUrlG); null, solange kein Austritt feststeht oder nichts übrig ist */
export async function abgeltung(q: Db | Tx, person: EmployeeRow, daten: Urlaubsdaten): Promise<Abgeltung | null> {
  if (!person.austritt) return null;
  const rest = urlaubskonto(daten.eingabe, person.austritt).at(-1)?.rest ?? 0;
  if (rest <= 0) return null;
  const monat = person.austritt.slice(0, 7);
  const [e] = await imMonat(q, [person], kalenderjahr(person.austritt), Number(monat.slice(5)));
  return { tage: rest, jeTag: tagesentgelt(e!), monat };
}

export const abgeltungSchema = z.object({
  employeeId: z.uuid(),
  tage: zehntel.min(1, "Trag die Tage ein."),
  betrag: inCents(z.number({ error: "Der Betrag fehlt" }).int().min(1, "Der Betrag fehlt").max(10_000_000_00)),
  monat: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, "Monat im Format JJJJ-MM"),
});

/** Trägt die Auszahlung als Bezug ein und nimmt die Tage vom Konto */
export async function urlaubAbgelten(actor: string, input: z.input<typeof abgeltungSchema>, heute: string): Promise<void> {
  const a = abgeltungSchema.parse(input);
  await withActor(actor, async (tx) => {
    const [person] = await tx.select().from(schema.employees).where(eq(schema.employees.id, a.employeeId)).for("update");
    if (!person?.austritt) throw new LohnError("Ausgezahlt wird Urlaub nur beim Ende der Beschäftigung (§ 7 Abs. 4 BUrlG). Trag zuerst den Austritt ein.");
    const daten = (await ladeUrlaubsdaten(tx, [person], kalenderjahr(heute))).get(person.id)!;
    const offen = (await abgeltung(tx, person, daten))?.tage ?? 0;
    if (a.tage > offen) throw new LohnError(`Übrig sind nur ${tage(Math.max(offen, 0))} Tage.`);
    const lohnangabeId = await saveLohnangabe(tx, {
      employeeId: a.employeeId,
      lohnart: "urlaubsabgeltung",
      bezeichnung: `Urlaubsabgeltung ${tage(a.tage)} Tage`,
      von: a.monat,
      betrag: a.betrag,
    });
    await tx.insert(urlaubBuchungen).values({
      employeeId: a.employeeId,
      jahr: kalenderjahr(person.austritt),
      art: "auszahlung",
      tage: a.tage,
      datum: person.austritt,
      notiz: `mit dem Lohn für ${monatsname(kalenderjahr(`${a.monat}-01`), Number(a.monat.slice(5)))}`,
      lohnangabeId,
    });
  });
}

// ------------------------------------------------------------------ Kürzung

export interface Kuerzung {
  jahr: number;
  grund: "elternzeit" | "unbezahlt";
  monate: number;
  tage: number;
}

/**
 * Volle Kalendermonate in Elternzeit, für die die Firma den Urlaub kürzen darf (§ 17 Abs. 1 BEEG, nur mit Erklärung), und
 * volle Monate unbezahlter Freistellung, in denen kein Urlaub entsteht (BAG 9 AZR 315/17). OpenBuch schlägt es vor und bucht nichts.
 */
export function kuerzungen(daten: Urlaubsdaten, konto: readonly Urlaubsjahr[]): Kuerzung[] {
  return konto.flatMap(({ jahr, anspruch }) =>
    (["elternzeit", "unbezahlt"] as const).flatMap((grund): Kuerzung[] => {
      const zeiten = daten.abwesenheiten.filter((a) => a.art === grund).flatMap(ohneArbeit);
      const monate = Array.from({ length: 12 }, (_, i) => monatsgrenzen(jahr, i + 1)).filter(({ erster, letzter }) =>
        tageVon(erster, letzter).every((tag) => zeiten.some((z) => z.von <= tag && (z.bis === null || tag <= z.bis))),
      ).length;
      const schon = daten.buchungen.some((b) => b.jahr === jahr && b.art === "korrektur" && b.tage < 0);
      return monate > 0 && !schon ? [{ jahr, grund, monate, tage: Math.floor((anspruch * monate) / 120) * 10 }] : [];
    }),
  );
}
