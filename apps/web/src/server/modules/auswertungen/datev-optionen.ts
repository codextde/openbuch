import { type DatevKontenangaben, datevZuordnungProblem, KONTENLAENGE_HOECHSTENS, KONTENLAENGE_STANDARD } from "@haben/import";
import type { Kontenrahmen } from "@haben/core";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { type Db, db, type Tx } from "../../db/index.ts";
import { datevKonten, datevOptionen } from "../../db/openbuch/datev.ts";
import { kontenZurAuswahl } from "../buchhaltung/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { DatevExportError } from "./datev-fehler.ts";

/*
 * Wie die Kanzlei den Stapel braucht: Länge der Sachkonten, zusätzliche Felder und ihre eigenen Kontonummern. Alles wirkt
 * nur in der Datei; das Journal und schon gebuchte Zeiträume bleiben, deshalb geht jede Änderung jederzeit.
 */

export const datevOptionenSchema = z.object({
  kontenlaenge: z.number().int().min(KONTENLAENGE_STANDARD).max(KONTENLAENGE_HOECHSTENS),
  leistungsdatum: z.boolean(),
  ustId: z.boolean(),
  paketMb: z.number().int().min(10, "Mindestens 10 MB").max(450, "Höchstens 450 MB, DATEV nimmt 465 MB je Paket an"),
});
export type DatevOptionen = z.infer<typeof datevOptionenSchema>;

const VORGABE: DatevOptionen = { kontenlaenge: KONTENLAENGE_STANDARD, leistungsdatum: false, ustId: false, paketMb: 100 };

export async function ladeDatevOptionen(q: Db | Tx = db): Promise<DatevOptionen> {
  const [zeile] = await q.select().from(datevOptionen);
  return zeile ? { kontenlaenge: zeile.kontenlaenge, leistungsdatum: zeile.leistungsdatum, ustId: zeile.ustId, paketMb: zeile.paketMb } : VORGABE;
}

export interface DatevKontoZuordnung {
  konto: string;
  ziel: string;
}

export const ladeDatevKonten = (kontenrahmen: Kontenrahmen, q: Db | Tx = db): Promise<DatevKontoZuordnung[]> =>
  q
    .select({ konto: datevKonten.konto, ziel: datevKonten.ziel })
    .from(datevKonten)
    .where(eq(datevKonten.kontenrahmen, kontenrahmen))
    .orderBy(asc(datevKonten.konto));

/** Für die Datei. Eine Zuordnung, die in DATEV die Steuer verändern würde, hält den Export an */
export async function datevKontenangaben(kontenrahmen: Kontenrahmen): Promise<DatevKontenangaben> {
  const [{ kontenlaenge }, zuordnungen] = await Promise.all([ladeDatevOptionen(), ladeDatevKonten(kontenrahmen)]);
  for (const { konto, ziel } of zuordnungen) {
    const problem = datevZuordnungProblem(kontenrahmen, konto, ziel);
    if (problem) throw new DatevExportError(`${problem} Entferne die Zuordnung ${konto} zu ${ziel} unter „Stapel an die Kanzlei anpassen“.`);
  }
  return { kontenlaenge, konten: new Map(zuordnungen.map((z) => [z.konto, z.ziel])) };
}

/** Für die Einstellungen: Optionen, Zuordnungen und die Namen der Konten im Kontenrahmen der Firma */
export async function datevAnpassung() {
  const { kontenrahmen } = await loadCompany();
  const [optionen, zuordnungen, konten] = await Promise.all([ladeDatevOptionen(), ladeDatevKonten(kontenrahmen), kontenZurAuswahl(kontenrahmen)]);
  return { kontenrahmen, optionen, zuordnungen, konten };
}

/** Die Nummern der Kanzlei dürfen kürzer sein als ihre Sachkontenlänge; dann füllt der Export sie mit Nullen auf */
const zuLang = (konten: readonly DatevKontoZuordnung[], laenge: number) => konten.find(({ ziel }) => ziel.length > laenge);

export async function speichereDatevOptionen(actor: string, eingabe: DatevOptionen): Promise<void> {
  const werte = datevOptionenSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    const lang = zuLang(await tx.select({ konto: datevKonten.konto, ziel: datevKonten.ziel }).from(datevKonten), werte.kontenlaenge);
    if (lang) throw new DatevExportError(`Das Konto ${lang.ziel} der Steuerberatung (für ${lang.konto}) hat mehr als ${werte.kontenlaenge} Stellen.`);
    await tx
      .insert(datevOptionen)
      .values({ id: 1, ...werte })
      .onConflictDoUpdate({ target: datevOptionen.id, set: werte });
  });
}

export const datevKontoSchema = z.object({
  kontenrahmen: z.enum(["SKR03", "SKR04"]),
  konto: z.string().regex(/^\d{4}$/, "Das Konto hat vier Ziffern."),
  /** Leer entfernt die Zuordnung */
  ziel: z
    .string()
    .trim()
    .regex(/^(?!0+$)\d{4,8}$/, "Das Konto der Steuerberatung hat 4 bis 8 Ziffern.")
    .or(z.literal("")),
});

export async function speichereDatevKonto(actor: string, eingabe: z.input<typeof datevKontoSchema>): Promise<void> {
  const { kontenrahmen, konto, ziel } = datevKontoSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    const stelle = and(eq(datevKonten.kontenrahmen, kontenrahmen), eq(datevKonten.konto, konto));
    if (ziel === "") {
      await tx.delete(datevKonten).where(stelle);
      return;
    }
    const problem = datevZuordnungProblem(kontenrahmen, konto, ziel);
    if (problem) throw new DatevExportError(problem, { felder: ["ziel"] });
    const { kontenlaenge } = await ladeDatevOptionen(tx);
    if (zuLang([{ konto, ziel }], kontenlaenge))
      throw new DatevExportError(`Die Sachkonten haben im Export ${kontenlaenge} Stellen; ${ziel} ist länger. Ändere zuerst die Länge der Sachkonten.`, {
        felder: ["ziel"],
      });
    await tx
      .insert(datevKonten)
      .values({ kontenrahmen, konto, ziel })
      .onConflictDoUpdate({ target: [datevKonten.kontenrahmen, datevKonten.konto], set: { ziel } });
  });
}
