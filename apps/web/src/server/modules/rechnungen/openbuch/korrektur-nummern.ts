import { formatDocumentNumber, kalenderjahr, numberFormatError, parseDocumentNumber } from "@haben/core";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { db, type schema, type Tx } from "../../../db/index.ts";
import { korrekturnummern as k } from "../../../db/openbuch/korrekturnummern.ts";
import { type Company, korrekturFormat } from "../../stammdaten/index.ts";
import { InvoiceError } from "../invoice-error.ts";
import {
  assertNumberingCurrent,
  circleContact,
  circleFor,
  lastNumber,
  lockNumbering,
  NumberSettingsChangedError,
  numberSettings,
  setNextNumber,
} from "../number-counter.ts";

/*
 * Eigener Nummernkreis für Stornos und Rechnungskorrekturen, ab Werk aus: Dann zählen sie wie bisher im Kreis der Rechnungen. Sein
 * Zähler steht in derselben Tabelle unter dem Kalenderjahr mit Minus, das dort sonst nie vorkommt; Sperren, Unique-Index und die Prüfung
 * auf vergebene Nummern gelten so für beide. Er beginnt jedes Jahr neu.
 */

export const VORSCHLAG = "RK-{JJJJ}-{NNN}";

/** Kreis der Stornos und Korrekturen; nach dem Kalenderjahr wie die der Rechnungen */
const korrekturkreis = (datum: string): number => -kalenderjahr(datum);

export interface Rechnungskreis {
  format: string;
  circle: number;
  numberContactId: string | null;
}

type Einstellungen = Pick<Company, "invoiceNumberFormat" | "invoiceCounterPerCustomer">;
type Beleg = { kind: (typeof schema.invoices.$inferSelect)["kind"]; issueDate: string; contactId: string | null };

/** Format und Kreis, in denen eine Rechnung, ein Storno oder eine Korrektur zählt */
export async function rechnungskreis(tx: Tx, { kind, issueDate, contactId }: Beleg, company: Einstellungen): Promise<Rechnungskreis> {
  const eigenes = kind === "rechnung" ? null : await korrekturFormat(tx);
  if (eigenes) return { format: eigenes, circle: korrekturkreis(issueDate), numberContactId: null };
  return {
    format: company.invoiceNumberFormat,
    circle: await circleFor(tx, "rechnung", issueDate),
    numberContactId: circleContact(company.invoiceCounterPerCustomer, contactId),
  };
}

/** Kommt eine Nummer des einen Formats auch im anderen vor? */
const ueberschneiden = (a: string, b: string, datum: string): boolean =>
  [1, 12, 123, 1_234, 12_345, 123_456].some(
    (zaehler) =>
      parseDocumentNumber(b, formatDocumentNumber(a, datum, zaehler, "10001"), datum) !== null ||
      parseDocumentNumber(a, formatDocumentNumber(b, datum, zaehler, "10001"), datum) !== null,
  );

const KOLLISION = "So heißen auch die Rechnungen. Nimm für Stornos und Korrekturen ein anderes Präfix, etwa RK-.";

/** Beim Ändern des Formats der Rechnungen: Es darf keine Nummer des eigenen Kreises ergeben */
export async function verlangeGetrennteNummern(tx: Tx, rechnungen: string, datum: string): Promise<void> {
  const eigenes = await korrekturFormat(tx);
  if (eigenes && ueberschneiden(eigenes, rechnungen, datum)) throw new InvoiceError(KOLLISION);
}

/** Nach dem Zählen, unter der Sperre der Hash-Kette: Gelten die Einstellungen noch, nach denen die Nummer entstand? */
export async function pruefeRechnungskreis(tx: Tx, beleg: Beleg, { format, circle, numberContactId }: Rechnungskreis): Promise<void> {
  const eigenes = beleg.kind === "rechnung" ? null : await korrekturFormat(tx);
  if (!eigenes && circle >= 0)
    return assertNumberingCurrent(tx, "rechnung", { format, date: beleg.issueDate, year: circle, contactId: numberContactId }, beleg.contactId);
  if (eigenes !== format || circle >= 0)
    throw new NumberSettingsChangedError("Die Nummernkreise wurden gerade in den Einstellungen geändert. Bitte noch einmal festschreiben.");
}

/** Beim Storno vor dem Entwurf, dessen Audit-Eintrag schon die Hash-Kette sperrt */
export async function sperreKorrekturkreis(tx: Tx, datum: string): Promise<void> {
  if (await korrekturFormat(tx)) await lockNumbering(tx, "rechnung", korrekturkreis(datum), null);
}

/** Kreis und Zähler einer Nummer aus einem anderen Programm, wenn sie zum eigenen Format der Stornos passt */
export async function fremderKorrekturkreis(tx: Tx, nummer: string, datum: string): Promise<{ circle: number; zaehler: number } | null> {
  const format = await korrekturFormat(tx);
  const gelesen = format ? parseDocumentNumber(format, nummer, datum) : null;
  return gelesen && { circle: -(gelesen.year ?? kalenderjahr(datum)), zaehler: gelesen.counter };
}

export const korrekturNummernSchema = z.object({
  /** null: zählen wieder mit den Rechnungen */
  format: z.string().trim().min(1).nullable(),
  /** Nächste laufende Nummer, etwa beim Umstieg aus einem anderen Programm */
  naechste: z.number().int().min(1).max(999_999),
});

/** Für die Karte in den Einstellungen */
export async function korrekturNummern(datum: string) {
  const [format, letzte] = await db.transaction((tx) => Promise.all([korrekturFormat(tx), lastNumber(tx, "rechnung", korrekturkreis(datum), null)]));
  return { format, vorschlag: VORSCHLAG, naechste: letzte + 1, datum };
}

const geprueft = (format: string): string => {
  const problem = numberFormatError(format);
  if (problem) throw new InvoiceError(problem);
  return format;
};

/** Format setzen, auch beim Umzug aus einer anderen Instanz; das der Rechnungen steht dann schon */
export async function setzeKorrekturFormat(tx: Tx, format: string | null, datum: string): Promise<void> {
  if (format && ueberschneiden(geprueft(format), (await numberSettings(tx, "rechnung")).format, datum)) throw new InvoiceError(KOLLISION);
  await tx
    .insert(k)
    .values({ id: 1, format })
    .onConflictDoUpdate({ target: k.id, set: { format, updatedAt: sql`now()` } });
}

export async function speichereKorrekturNummern(actor: string, eingabe: z.input<typeof korrekturNummernSchema>, datum: string): Promise<void> {
  const { format, naechste } = korrekturNummernSchema.parse(eingabe);
  await withActor(actor, async (tx) => {
    const circle = korrekturkreis(datum);
    // Wie beim Festschreiben: erst der Kreis, dann mit dem ersten Schreiben die Hash-Kette
    await lockNumbering(tx, "rechnung", circle, null);
    await setzeKorrekturFormat(tx, format, datum);
    if (!format || naechste === (await lastNumber(tx, "rechnung", circle, null)) + 1) return;
    const gesetzt = await setNextNumber(tx, "rechnung", circle, naechste, null);
    if (!gesetzt.ok) throw new InvoiceError(`Die nächste Nummer muss größer als ${formatDocumentNumber(format, datum, gesetzt.last)} sein.`);
  });
}
