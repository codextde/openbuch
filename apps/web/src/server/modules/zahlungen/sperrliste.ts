import { compactIban, isValidIban } from "@haben/core";
import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, type Db, type Tx } from "../../db/index.ts";
import { ibanSperren } from "../../db/openbuch/zahlungen.ts";
import { ZahlungError } from "./zahlung-error.ts";

/*
 * Eigene Sperrliste: An eine IBAN darauf erzeugt Haben keine Überweisung. Eine amtliche, maschinenlesbare Liste von IBANs aus
 * Betrugsmeldungen gibt es frei nicht; wer eine hat (Verband, Bank), liest sie als CSV ein.
 */

const ibanFeld = z.string().trim().max(60).transform(compactIban).refine(isValidIban, "Die IBAN stimmt nicht (Prüfziffer oder Länge).");
const grund = z.string().trim().max(200, "Grund: höchstens 200 Zeichen").default("");

export const sperreSchema = z.object({ iban: ibanFeld, grund });
export const sperrenCsvSchema = z.object({ text: z.string().max(5_000_000, "Die Datei ist zu groß.") });

export const listSperren = () => db.select().from(ibanSperren).orderBy(desc(ibanSperren.createdAt), ibanSperren.iban).limit(5000);

/** Der Grund je gesperrter IBAN */
export async function gesperrteIbans(ibans: readonly string[], q: Db | Tx = db): Promise<Map<string, string>> {
  const gesucht = [...new Set(ibans.map(compactIban))];
  if (gesucht.length === 0) return new Map();
  const rows = await q.select({ iban: ibanSperren.iban, grund: ibanSperren.grund }).from(ibanSperren).where(inArray(ibanSperren.iban, gesucht));
  return new Map(rows.map((r) => [r.iban, r.grund]));
}

export const sperrText = (grundText: string) => `IBAN steht auf deiner Sperrliste${grundText ? ` (${grundText})` : ""}`;

export async function sperren(actor: string, eingabe: z.output<typeof sperreSchema>): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(ibanSperren)
      .values({ ...eingabe, quelle: "eigen", createdBy: actor })
      .onConflictDoUpdate({ target: ibanSperren.iban, set: { grund: eingabe.grund } }),
  );
}

export async function entsperren(actor: string, id: string): Promise<void> {
  await withActor(actor, (tx) => tx.delete(ibanSperren).where(eq(ibanSperren.id, id)));
}

/** IBAN je Zeile, danach frei der Grund; Trennzeichen Semikolon, Komma oder Tabulator, Kopfzeile erlaubt */
export function sperrenAusCsv(text: string): { eintraege: { iban: string; grund: string }[]; ungueltig: number } {
  const zeilen = text
    .replace(/^\uFEFF/, "")
    .split(/\r?\n/)
    .map((zeile) => zeile.split(/[;,\t]/).map((feld) => feld.trim().replace(/^"|"$/g, "").trim()))
    .filter((felder) => felder.some(Boolean));
  const eintraege = new Map<string, string>();
  const ungueltig = zeilen.filter((felder, index) => {
    const spalte = felder.findIndex((feld) => isValidIban(feld));
    if (spalte < 0) return index > 0 || felder.some((feld) => /\d{6}/.test(feld));
    const rest = felder.filter((feld, i) => i !== spalte && feld !== "").join(", ");
    eintraege.set(compactIban(felder[spalte]!), rest.slice(0, 200));
    return false;
  }).length;
  return { eintraege: [...eintraege].map(([iban, text_]) => ({ iban, grund: text_ })), ungueltig };
}

export async function sperrenEinlesen(actor: string, text: string): Promise<{ neu: number; bekannt: number; ungueltig: number }> {
  const { eintraege, ungueltig } = sperrenAusCsv(text);
  if (eintraege.length === 0) throw new ZahlungError("In der Datei steht keine gültige IBAN. Erwartet wird je Zeile eine IBAN, dahinter gern der Grund.");
  const neu = await withActor(actor, async (tx) => {
    const rows = await tx
      .insert(ibanSperren)
      .select(
        sql`select gen_random_uuid(), e.iban, e.grund, 'csv', ${actor}, now() from jsonb_to_recordset(${JSON.stringify(eintraege)}::text::jsonb) as e(iban text, grund text)`,
      )
      .onConflictDoNothing()
      .returning({ id: ibanSperren.id });
    return rows.length;
  });
  return { neu, bekannt: eintraege.length - neu, ungueltig };
}
