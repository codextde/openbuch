import { type Cents, formatEuro, gruppierteIban } from "@haben/core";
import { inArray } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { transferCandidates, type TransferCandidate, vorabBetrag } from "../bank/index.ts";
import type { Vorbereitete } from "./vorbereiten.ts";

/*
 * Zwischen Vorbereiten und Überweisen kann jemand den Lieferanten, die Bankverbindung oder den Betrag am Beleg ändern. Was anders
 * ist, als die Person es beim Vorbereiten sah, steht in der Liste und am Auftrag und geht nur nach einer Rückfrage hinaus.
 */

/** Offene Belege, wie sie jetzt sind, auch ungebuchte mit einer Überweisung, je mit ihrem Gesamtbetrag */
export async function belegeJetzt(ids?: string[]): Promise<(TransferCandidate & { gesamt: Cents })[]> {
  const belege = await transferCandidates(ids, { vorab: true });
  if (belege.length === 0) return [];
  const d = schema.documents;
  const offene = belege.map((c) => c.documentId);
  const brutto = await db.select({ id: d.id, gross: vorabBetrag }).from(d).where(inArray(d.id, offene));
  const gesamt = new Map(brutto.map((b) => [b.id, b.gross]));
  return belege.map((c) => ({ ...c, gesamt: gesamt.get(c.documentId) ?? c.open }));
}

const name = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

export type Vorbereitung = Pick<Vorbereitete, "betrag" | "belegBetrag" | "belegEmpfaenger" | "empfaenger" | "iban">;

/** Was am Beleg jetzt anders ist; `iban` steht nur an Überweisungen, die vor dem Buchen vorbereitet sind */
export function seitVorbereitung(v: Vorbereitung, jetzt: Pick<TransferCandidate, "iban" | "empfaenger" | "supplierName"> & { gesamt: Cents }): string[] {
  const texte: string[] = [];
  const andereIban = v.iban !== "" && jetzt.iban !== null && jetzt.iban !== v.iban;
  if (andereIban)
    texte.push(`Vorbereitet für ${v.empfaenger}, ${gruppierteIban(v.iban)}, jetzt ginge das Geld an ${jetzt.empfaenger}, ${gruppierteIban(jetzt.iban!)}`);
  else if (v.belegEmpfaenger !== null && name(jetzt.supplierName) !== name(v.belegEmpfaenger || v.empfaenger))
    texte.push(
      v.belegEmpfaenger
        ? `Beim Vorbereiten stand am Beleg ${v.belegEmpfaenger}, jetzt ${jetzt.supplierName}`
        : `Überwiesen wird an ${v.empfaenger}, am Beleg steht jetzt ${jetzt.supplierName}`,
    );
  if (v.belegBetrag !== null && v.belegBetrag !== jetzt.gesamt)
    texte.push(`Beim Vorbereiten lautete der Beleg auf ${formatEuro(v.belegBetrag)}, jetzt auf ${formatEuro(jetzt.gesamt)}`);
  // Ohne Betrag am Beleg gilt, was die Person eintrug
  if (v.belegBetrag === null && v.iban !== "" && v.betrag !== jetzt.gesamt)
    texte.push(`Beim Vorbereiten sind ${formatEuro(v.betrag)} eingetragen worden, der Beleg lautet jetzt auf ${formatEuro(jetzt.gesamt)}`);
  return texte;
}
