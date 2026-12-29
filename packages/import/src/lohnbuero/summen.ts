import { kontoart, lohnbueroArtVonKonto, MIT_EMPFAENGER, type Kontenrahmen, type LohnbueroPosten } from "@haben/core";

type Buchungsteil = Omit<LohnbueroPosten, "schluessel">;

/**
 * Summen je Konto und Kostenstelle in der Reihenfolge der Datei, Beiträge und Einbehalte je Empfänger. Eine
 * Kostenstelle zählt nur auf Erfolgskonten. Konten, die sich ausgleichen, fallen weg, etwa das Lohn- und
 * Gehaltsverrechnungskonto (SKR03 1755, SKR04 3790), über das viele Büros jede Zeile buchen.
 */
export function lohnbueroPosten(teile: readonly Buchungsteil[], kontenrahmen: Kontenrahmen): LohnbueroPosten[] {
  const summen = new Map<string, LohnbueroPosten>();
  for (const roh of teile) {
    const bestand = roh.konto !== null && kontoart(kontenrahmen, roh.konto) === "bestand";
    const teil = bestand ? { ...roh, kost1: null, kost2: null } : roh;
    const schluessel = teil.konto ?? teil.bezeichnung ?? "";
    const art = teil.konto === null ? null : lohnbueroArtVonKonto(kontenrahmen, teil.konto);
    const jeText = teil.konto === null || (art !== null && MIT_EMPFAENGER.includes(art));
    const key = [schluessel, teil.kost1, teil.kost2, jeText ? teil.bezeichnung : ""].join("|");
    const vorhanden = summen.get(key);
    if (!vorhanden) summen.set(key, { ...teil, schluessel });
    else {
      const gleicherText = vorhanden.bezeichnung === teil.bezeichnung;
      summen.set(key, { ...vorhanden, saldo: vorhanden.saldo + teil.saldo, bezeichnung: gleicherText ? vorhanden.bezeichnung : null });
    }
  }
  return [...summen.values()].filter((p) => p.saldo !== 0);
}
