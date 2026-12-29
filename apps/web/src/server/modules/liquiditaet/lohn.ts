import { lohnAbgabenPosten, lohnPosten, type LiquiditaetsPosten } from "@haben/core";
import { lohnStand, lohnVorschau } from "../lohn/index.ts";
import { lohnbueroVorschau } from "../lohnbuero/index.ts";
import type { Kontext } from "./kontext.ts";

/**
 * Schalter „Lohn in der Liquiditätsvorschau“: die Einstellung (null = automatisch), was automatisch gilt (eine Abrechnung
 * ist festgeschrieben oder der Lohn aus dem Lohnbüro gebucht) und ob es Mitarbeiter oder Lohnbuchungen gibt
 */
export interface LohnSchalter {
  einstellung: boolean | null;
  automatisch: boolean;
  mitarbeiter: boolean;
}

/*
 * Lohn (#1381): Automatisch zählt er, sobald eine nicht stornierte Abrechnung in Haben festgeschrieben ist; wer extern abrechnet und den
 * Lohn als Beleg bucht, hätte ihn sonst doppelt. Die Einstellung in den Firmendaten übersteuert das. Posten und Hinweise
 * rechnet `lohnPosten` (liquiditaet-lohn.ts) aus den Daten des Moduls `lohn`. Lohn trägt keine Umsatzsteuer: Beschäftigte sind
 * nicht selbständig tätig (§ 2 Abs. 2 Nr. 1 UStG, https://www.gesetze-im-internet.de/ustg_1980/__2.html).
 *
 * Lohnbuchungen aus einem Lohnbüro stehen auf denselben Konten und zählen ebenso automatisch. Beschäftigte, deren Lohn Haben nicht
 * rechnen kann, sind in den Monaten keine Lücke, die eine Lohnbuchung abdeckt.
 */
export async function lohnPostenLaden(k: Kontext): Promise<{ posten: LiquiditaetsPosten[]; hinweise: string[]; schalter: LohnSchalter }> {
  const stand = await lohnStand();
  const buero = await lohnbueroVorschau(k.heute, k.bis);
  const automatisch = stand.festgeschrieben || buero !== null;
  const schalter = { einstellung: k.liquiditaetLohn, automatisch, mitarbeiter: stand.mitarbeiter || buero !== null };
  if (!(k.liquiditaetLohn ?? automatisch)) return { posten: [], hinweise: [], schalter };
  const vorschau = await lohnVorschau(k.heute, k.bis);
  const eingabe = {
    heute: k.heute,
    bis: k.bis,
    bundesland: k.bundesland,
    bankdatenAb: k.bankdatenAb,
    ...vorschau,
    ...(buero && {
      anteile: [...vorschau.anteile, ...buero.anteile],
      luecken: vorschau.luecken.filter((l) => l.grund !== "unbekannt" || !buero.monate.has(`${l.jahr}-${l.monat}`)),
      lstTurnus: buero.lstTurnus,
    }),
  };
  const lohn = lohnPosten(eingabe);
  const abgaben = lohnAbgabenPosten(eingabe);
  const posten = [...lohn.posten, ...abgaben.posten];
  // Ohne eigene Mitarbeiter führen Lohnsteuer-Anmeldung und SV-Meldeportal ins Leere
  const ziele = stand.mitarbeiter || !buero ? posten : posten.map((p) => ({ ...p, quelle: { art: "lohnbuchung" as const, id: p.quelle.id } }));
  return { posten: ziele, hinweise: [...new Set([...lohn.hinweise, ...abgaben.hinweise])], schalter };
}
