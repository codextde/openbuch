import {
  type Bundesland,
  feiertageAmOrt,
  finanzamtsnummer,
  inCents,
  isValidIban,
  OERTLICHE_FEIERTAGE,
  type OertlicherFeiertag,
  SteuernummerError,
  toElsterSteuernummer,
  URLAUBSVERFALL,
  type Urlaubsverfall,
} from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { type Lohnbetrieb, openbuchEinstellungen } from "../../db/openbuch/lohn.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { LohnError } from "./employees.ts";

/*
 * Betriebsdaten für den Lohn (Einstellungen › Lohn): Betriebsnummer, Wirtschaftszweig, eigene Steuernummer der
 * Betriebsstätte, Ansprechpartner und der Tag der Erinnerung.
 */

/** Wirtschaftsbereiche mit Sofortmeldung (§ 28a Abs. 4 SGB IV, https://www.gesetze-im-internet.de/sgb_4/__28a.html) */
export const SOFORTMELDUNG_BRANCHEN = {
  bau: "Baugewerbe",
  gast: "Gaststätten und Beherbergung",
  personen: "Personenbeförderung",
  transport: "Spedition, Transport, Logistik und Lieferdienste",
  schausteller: "Schausteller",
  reinigung: "Gebäudereinigung",
  messe: "Auf- und Abbau von Messen und Ausstellungen",
  fleisch: "Fleischwirtschaft ohne Handwerk",
  prostitution: "Prostitutionsgewerbe",
  wach: "Wach- und Sicherheitsgewerbe",
  friseur: "Friseur- und Kosmetikgewerbe",
} as const;

const BRANCHEN = Object.keys(SOFORTMELDUNG_BRANCHEN) as (keyof typeof SOFORTMELDUNG_BRANCHEN)[];

export const lohnbetriebSchema = z.object({
  betriebsnummer: z
    .string()
    .trim()
    .regex(/^(\d{8})?$/, "Betriebsnummer mit 8 Ziffern")
    .default(""),
  branche: z.enum(["", "keiner", ...BRANCHEN]).default(""),
  lohnsteuernummer: z.string().trim().max(20).default(""),
  ansprechpartner: z.string().trim().max(100).default(""),
  telefon: z.string().trim().max(40).default(""),
  teilmonat: z.enum(["kalendertage", "dreissigstel", "arbeitstage"]).default("kalendertage"),
  uvBetriebsnummer: z
    .string()
    .trim()
    .regex(/^(\d{8})?$/, "Betriebsnummer der Berufsgenossenschaft mit 8 Ziffern")
    .default(""),
  uvUnternehmensnummer: z
    .string()
    .trim()
    .regex(/^(\d{15})?$/, "Unternehmensnummer mit 15 Ziffern")
    .default(""),
  uvTarifstelle: z.string().trim().max(20).default(""),
  uvHoechstbetrag: inCents(z.number().int().min(1).max(1_000_000_00)).nullable().default(null),
  finanzamtIban: z
    .string()
    .transform((s) => s.replace(/\s+/g, "").toUpperCase())
    .refine((s) => s === "" || isValidIban(s), "Die IBAN des Finanzamts ist ungültig")
    .default(""),
  finanzamtLastschrift: z.boolean().default(false),
  oertlicheFeiertage: z.array(z.enum(Object.keys(OERTLICHE_FEIERTAGE) as [OertlicherFeiertag, ...OertlicherFeiertag[]])).default([]),
  urlaubsverfall: z.enum(Object.keys(URLAUBSVERFALL) as [Urlaubsverfall, ...Urlaubsverfall[]]).default("maerz"),
  kirchePauschal: z.enum(["nachweis", "vereinfacht"]).default("nachweis"),
  attestAbTag: z.number().int().min(1).max(4).default(4),
  pruefungAm: z.iso.date("Trag den Tag ein, an dem die Prüfung zu Ende war.").nullable().default(null),
  pruefungBis: z
    .string()
    .regex(/^(\d{4}-(0[1-9]|1[0-2]))?$/, "Wähl den letzten geprüften Monat.")
    .default(""),
  erinnerungstag: z.number().int().min(1, "Tag von 1 bis 28").max(28, "Tag von 1 bis 28").nullable().default(null),
}) satisfies z.ZodType<Lohnbetrieb, unknown>;

export type { Lohnbetrieb };

const BEREICH = "lohn";

export async function loadLohnbetrieb(q: Db | Tx = db): Promise<Lohnbetrieb> {
  const [zeile] = await q.select({ werte: openbuchEinstellungen.werte }).from(openbuchEinstellungen).where(eq(openbuchEinstellungen.bereich, BEREICH));
  return lohnbetriebSchema.parse(zeile?.werte ?? {});
}

export async function saveLohnbetrieb(actor: string, input: z.input<typeof lohnbetriebSchema>): Promise<void> {
  const werte = lohnbetriebSchema.parse(input);
  if (werte.lohnsteuernummer) await pruefeSteuernummer(werte.lohnsteuernummer);
  await withActor(actor, async (tx) => {
    await tx
      .insert(openbuchEinstellungen)
      .values({ bereich: BEREICH, werte })
      .onConflictDoUpdate({ target: openbuchEinstellungen.bereich, set: { werte, geaendertAt: new Date() } });
  });
}

async function pruefeSteuernummer(steuernummer: string): Promise<void> {
  const { bundesland } = await loadCompany();
  if (!bundesland) throw new LohnError("Für die Steuernummer der Betriebsstätte fehlt das Bundesland in den Firmendaten.");
  try {
    toElsterSteuernummer(steuernummer, bundesland);
  } catch (error) {
    if (error instanceof SteuernummerError) throw new LohnError(`Steuernummer der Betriebsstätte: ${error.message}`);
    throw error;
  }
}

/** Ob die Sofortmeldung Pflicht ist; null, solange der Wirtschaftszweig nicht angegeben ist */
export const sofortmeldungPflicht = (b: Pick<Lohnbetrieb, "branche">): boolean | null => (b.branche === "" ? null : b.branche !== "keiner");

/** Bundesfinanzamtsnummer; leer, wenn die Steuernummer nicht zum Bundesland passt */
function amtsnummer(steuernummer: string, land: Bundesland | null): string {
  try {
    return land ? finanzamtsnummer(toElsterSteuernummer(steuernummer, land)) : "";
  } catch (error) {
    if (error instanceof SteuernummerError) return "";
    throw error;
  }
}

/**
 * Firma mit der Steuernummer, unter der sie die Lohnsteuer anmeldet. Gehört sie zu einem anderen Finanzamt als die der
 * Firma, steht statt des Namens aus den Firmendaten dessen Nummer; Namen kennt OpenBuch nicht.
 */
export async function lohnsteuerFirma(q: Db | Tx = db) {
  const [company, betrieb] = await Promise.all([loadCompany(q), loadLohnbetrieb(q)]);
  if (!betrieb.lohnsteuernummer) return company;
  const eigenes = amtsnummer(betrieb.lohnsteuernummer, company.bundesland);
  const finanzamt = eigenes === amtsnummer(company.steuernummer, company.bundesland) ? company.finanzamt : `Finanzamt ${eigenes}`;
  return { ...company, steuernummer: betrieb.lohnsteuernummer, finanzamt };
}

/** Feiertage eines Jahres am Ort des Betriebs, mit denen der Gemeinde */
export async function ladeFeiertage(q: Db | Tx = db): Promise<(jahr: number) => Map<string, string>> {
  const [{ bundesland }, { oertlicheFeiertage }] = await Promise.all([loadCompany(q), loadLohnbetrieb(q)]);
  return (jahr) => feiertageAmOrt(jahr, { land: bundesland, oertlich: oertlicheFeiertage });
}
