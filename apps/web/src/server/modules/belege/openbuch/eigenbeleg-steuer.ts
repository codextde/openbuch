import type { BasisPoints, Cents } from "@haben/core";
import { eq, notExists, sql } from "drizzle-orm";
import type { db, Tx } from "../../../db/index.ts";
import { belegSeiten, eigenbelege } from "../../../db/openbuch/belege.ts";
import { sha256Of } from "../../../storage.ts";
import { DocumentError } from "../document-error.ts";
import type { Document } from "../documents.ts";

/*
 * Ein Eigenbeleg ist keine Rechnung und berechtigt nicht zum Vorsteuerabzug (§ 15 Abs. 1 Satz 1 Nr. 1 UStG). OpenBuch merkt sich
 * die Prüfsumme jedes Eigenbelegs, den es schreibt: So gilt das für jeden Beleg und Dauerbeleg mit dieser Datei, auch nach dem
 * Neuerfassen, dem Umbenennen oder einem zweiten Upload.
 */

/** Vor oder mit dem Speichern als Beleg: Bricht das ab, bleibt höchstens eine Prüfsumme ohne Beleg */
export async function merkeEigenbeleg(tx: Tx, bytes: Uint8Array): Promise<void> {
  await tx
    .insert(eigenbelege)
    .values({ pruefsumme: sha256Of(bytes) })
    .onConflictDoNothing();
}

async function istEigenbeleg(q: Tx | typeof db, sha256: string): Promise<boolean> {
  const [direkt] = await q.select({ pruefsumme: eigenbelege.pruefsumme }).from(eigenbelege).where(eq(eigenbelege.pruefsumme, sha256));
  if (direkt) return true;
  // Mit „Seiten bearbeiten“ neu geschrieben: Es zählt, woraus die Datei entstand
  const quellen = await q
    .select({
      fremd: notExists(q.select({ eins: sql`1` }).from(eigenbelege).where(eq(eigenbelege.pruefsumme, belegSeiten.quelleSha256))).mapWith(Boolean),
    })
    .from(belegSeiten)
    .where(eq(belegSeiten.ergebnis, sha256));
  return quellen.length > 0 && quellen.every((quelle) => !quelle.fremd);
}

/** Beim Buchen; die Steuer nach § 13b UStG schuldet und zieht man auch ohne Rechnung */
export async function pruefeEigenbelegBuchung(
  tx: Tx,
  doc: Pick<Document, "sha256" | "reverseCharge">,
  betraege: readonly { tax: Cents; vorsteuerAnteil: BasisPoints | null }[],
): Promise<void> {
  if (doc.reverseCharge || !betraege.some((b) => b.tax !== 0 && b.vorsteuerAnteil !== 0) || !(await istEigenbeleg(tx, doc.sha256))) return;
  throw new DocumentError(
    "Ein Eigenbeleg berechtigt nicht zum Vorsteuerabzug. Trag den ganzen Betrag mit 0 % ein. Hast du die Rechnung doch noch, lade sie als eigenen Beleg hoch.",
  );
}

/** Eine Vorlage, deren Dokument ein Eigenbeleg ist, trägt keine Vorsteuer */
export async function pruefeEigenbelegVorlage(
  q: Tx | typeof db,
  sha256: string | null,
  v: { taxShown: boolean; kleinbetrag: boolean; amounts: readonly { tax: Cents }[] },
): Promise<void> {
  if (!sha256 || !(v.taxShown || v.kleinbetrag || v.amounts.some((a) => a.tax !== 0)) || !(await istEigenbeleg(q, sha256))) return;
  throw new DocumentError(
    "Ein Eigenbeleg berechtigt nicht zum Vorsteuerabzug. Stell „Umsatzsteuer im Dokument“ auf „Nicht ausgewiesen“ oder lade den Vertrag hoch.",
  );
}
