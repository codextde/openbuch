import { inCents } from "@haben/core";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { BENACHRICHTIGUNG_ARTEN, type BenachrichtigungArt, BENACHRICHTIGUNGEN, wegeVon } from "../../../openbuch/benachrichtigung/arten.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { benachrichtigungWahl as w } from "../../db/openbuch/benachrichtigung.ts";
import type { Betrachter } from "../../rechte/betrachter.ts";

/** Was jede Person wie erfahren will. Eine eigene Wahl ist keine Geschäftsangabe und steht nicht im Änderungsprotokoll */

const wege = z.object({ app: z.boolean(), mail: z.boolean(), push: z.boolean() });
const stunde = z.int().min(0).max(23);
const betrag = inCents(z.int().min(0).max(1_000_000_000_00));

export const wahlSchema = z
  .object({
    wege: z.partialRecord(z.enum(BENACHRICHTIGUNG_ARTEN), wege),
    eingangAb: betrag,
    ausgangAb: betrag,
    standUnter: inCents(z.int().min(-1_000_000_000_00).max(1_000_000_000_00)).nullable(),
    mailTakt: z.enum(["sofort", "taeglich"]),
    mailStunde: stunde,
    ruheVon: stunde.nullable(),
    ruheBis: stunde.nullable(),
  })
  .refine(({ ruheVon, ruheBis }) => (ruheVon === null) === (ruheBis === null), { message: "Trag Anfang und Ende der Ruhezeit ein.", path: ["ruheBis"] })
  .refine(({ ruheVon, ruheBis }) => ruheVon === null || ruheVon !== ruheBis, { message: "Anfang und Ende der Ruhezeit sind gleich.", path: ["ruheBis"] });
export type Wahl = z.output<typeof wahlSchema>;

type Zeile = typeof w.$inferSelect;
const VORGABE: Omit<Zeile, "id"> = {
  wege: {},
  eingangAb: 0 as Zeile["eingangAb"],
  ausgangAb: 100_000 as Zeile["ausgangAb"],
  standUnter: null,
  mailTakt: "sofort",
  mailStunde: 8,
  mailZuletztAt: null,
  ruheVon: null,
  ruheBis: null,
  mailVersuche: 0,
  mailNaechsterAt: null,
  mailAbgelehnt: null,
};

export type GespeicherteWahl = Omit<Zeile, "id">;

export async function ladeWahl(userId: string, q: Db | Tx = db): Promise<GespeicherteWahl> {
  const [zeile] = await q.select().from(w).where(eq(w.id, userId));
  const { id: _, ...wahl } = zeile ?? { id: userId, ...VORGABE };
  return wahl;
}

/** Wer seine Wahl speichert, will E-Mails: Nach einem Fehler beginnt der Versand von vorn, auch an eine abgelehnte Adresse */
export async function speichereWahl(userId: string, eingabe: Wahl): Promise<void> {
  const wahl = { ...wahlSchema.parse(eingabe), mailVersuche: 0, mailNaechsterAt: null, mailAbgelehnt: null };
  await db
    .insert(w)
    .values({ id: userId, ...wahl })
    .onConflictDoUpdate({ target: w.id, set: wahl });
}

/** Wovon eine Person erfahren kann: nur, was sie auch öffnen darf */
export const artenFuer = ({ oeffnet, unterlagen }: Betrachter): BenachrichtigungArt[] =>
  BENACHRICHTIGUNG_ARTEN.filter((art) => oeffnet(BENACHRICHTIGUNGEN[art].seite) && (art !== "unterlagen" || unterlagen));

/** Für die Einstellungen: jede Art mit den Wegen, die gerade gelten */
export async function wahlFuerFormular(userId: string): Promise<Wahl> {
  const { mailZuletztAt: _z, mailVersuche: _v, mailNaechsterAt: _n, mailAbgelehnt: _a, ...wahl } = await ladeWahl(userId);
  return { ...wahl, wege: Object.fromEntries(BENACHRICHTIGUNG_ARTEN.map((art) => [art, wegeVon(wahl.wege, art)])) };
}

/** Warum E-Mails an diese Adresse gerade nicht ankommen; null, wenn nichts bekannt ist */
export async function mailStoerung(userId: string, adresse: string): Promise<"abgelehnt" | "wartet" | null> {
  const { mailAbgelehnt, mailVersuche } = await ladeWahl(userId);
  if (mailAbgelehnt === adresse) return "abgelehnt";
  return mailVersuche > 0 ? "wartet" : null;
}
