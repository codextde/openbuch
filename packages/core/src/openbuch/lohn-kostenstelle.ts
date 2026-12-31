import { kontoart } from "../ledger.ts";
import type { Kontenrahmen, PostingLine } from "../posting.ts";

/** Kostenstelle der Person an jede Zeile mit Aufwand oder Ertrag; Verbindlichkeiten und Steuer haben keine */
export const mitKostenstelle = (lines: readonly PostingLine[], kostenstelle: string, kontenrahmen: Kontenrahmen): PostingLine[] =>
  lines.map((l) => (kostenstelle !== "" && kontoart(kontenrahmen, l.account) !== "bestand" ? { ...l, kost1: kostenstelle } : l));
