import { istStundenlohn } from "../lohnarten.ts";
import type { Cents } from "../money.ts";
import { sozialversicherungJahr } from "../sozialversicherung/index.ts";
import { arbeitstageImZeitraum } from "./kalender.ts";
import { kurzfristigFehler, pauschal25Fehler } from "./kurzfristig.ts";
import { pauschaleSteuer } from "./pauschal.ts";
import { nettoposten } from "./posten.ts";
import { type Bestandteil, type LohnabrechnungEingabe, regelmaessigesEntgelt, type Steuern } from "./typen.ts";
import { type Abrechnungszeitraum, abrechnungszeitraum, anteiligesGehalt } from "./zeitraum.ts";

/* Voraussetzungen und Steuern der Sonderfälle: mehrere Beschäftigungen, kurzfristig, pauschale Lohnsteuer von 20 und 25 % */

/** Lohnart der Zeile, mit der die Person die pauschale Steuer selbst trägt */
export const PAUSCHSTEUER_SELBST = "pauschsteuer_selbst";

/** Eingetragene Stunden eines Monats in Hundertsteln, aus Posten oder den Bestandteilen einer Abrechnung */
export function eingetrageneStunden(zeilen: readonly { lohnart?: string; menge?: number }[]): { stunden: number; ueberstunden: number } {
  const summe = (zaehlt: (lohnart: string | undefined) => boolean) => zeilen.filter((z) => zaehlt(z.lohnart)).reduce((s, z) => s + (z.menge ?? 0), 0);
  return { stunden: summe(istStundenlohn), ueberstunden: summe((lohnart) => lohnart === "ueberstunden") };
}

/** Arbeitstage und Stunden eines Monats: eingetragene Stunden, sonst die vereinbarte Arbeitszeit, dazu die Überstunden */
function arbeitImMonat(z: Abrechnungszeitraum, arbeitszeit: readonly number[], eingetragen: ReturnType<typeof eingetrageneStunden>) {
  const jeTag = arbeitszeit.map((stunden, i) => ({ stunden, woche: arbeitszeit.map((_, j) => (i === j ? 1 : 0)) }));
  const vereinbart = z.lohnzeiten.reduce(
    (s, zeit) => s + jeTag.reduce((t, { stunden, woche }) => t + stunden * arbeitstageImZeitraum(zeit.von, zeit.bis, woche), 0),
    0,
  );
  const arbeitstage = z.lohnzeiten.reduce((s, zeit) => s + arbeitstageImZeitraum(zeit.von, zeit.bis, arbeitszeit), 0);
  return { arbeitstage, stunden: (eingetragen.stunden || vereinbart) + eingetragen.ueberstunden };
}

/**
 * Lohn, Arbeitstage und Stunden der ganzen Beschäftigung, denn die Grenzen der 25 % gelten im Durchschnitt „während der
 * Beschäftigungsdauer“ (§ 40a Abs. 1 Satz 2 Nr. 1 und Abs. 4 Nr. 1 EStG)
 */
function inDerBeschaeftigung(e: LohnabrechnungEingabe, lohn: Cents, z: Abrechnungszeitraum, arbeitszeit: readonly number[]) {
  const { eintritt, austritt, monatsgehalt, stundenlohn } = e.stammdaten;
  const nummer = (tag: string) => Number(tag.slice(0, 4)) * 12 + Number(tag.slice(5, 7)) - 1;
  const [von, bis] = [nummer(eintritt), nummer(austritt ?? eintritt)];
  const dieser = { lohn, ...arbeitImMonat(z, arbeitszeit, eingetrageneStunden(e.posten ?? [])) };
  return Array.from({ length: bis - von + 1 }, (_, i) => ({ jahr: Math.floor((von + i) / 12), monat: ((von + i) % 12) + 1 }))
    .filter((m) => m.jahr !== e.jahr || m.monat !== e.monat)
    .reduce((summe, { jahr, monat }) => {
      const zeitraum = abrechnungszeitraum(jahr, monat, eintritt, austritt, e.fehlzeiten);
      if (!zeitraum) return summe;
      const fest = e.kurzfristigMonate?.find((m) => m.jahr === jahr && m.monat === monat);
      const arbeit = arbeitImMonat(zeitraum, arbeitszeit, fest ?? { stunden: 0, ueberstunden: 0 });
      const vereinbart =
        stundenlohn === undefined
          ? (anteiligesGehalt(monatsgehalt, zeitraum, jahr, monat, e.teilmonat?.methode ?? "kalendertage", arbeitszeit) ?? 0)
          : Math.round((arbeit.stunden * stundenlohn) / 100);
      return {
        lohn: summe.lohn + (fest?.lohn ?? vereinbart),
        arbeitstage: summe.arbeitstage + arbeit.arbeitstage,
        stunden: summe.stunden + arbeit.stunden,
      };
    }, dieser);
}

/** Was gegen die gewählte Einordnung spricht; geprüft wird in jedem Monat, denn die Voraussetzungen können wegfallen */
export function sonderfallFehler(e: LohnabrechnungEingabe, lohn: Cents, z: Abrechnungszeitraum): string | null {
  const s = e.stammdaten;
  const grenze = sozialversicherungJahr(e.jahr)?.werte.geringfuegigkeitsgrenze;
  if (grenze === undefined) return null;
  const arbeitszeit = e.teilmonat?.arbeitszeit ?? [];
  if (s.pauschal && (e.posten ?? []).some((p) => p.steuer === "abfindung")) {
    return "Eine Abfindung neben pauschal besteuertem Lohn rechnet OpenBuch nicht. Stell die Person für den Monat auf die Steuermerkmale (ELStAM) um.";
  }
  if (s.kurzfristig) {
    const dauer = { ...s, kurzfristig: s.kurzfristig, arbeitszeit };
    const fehler = kurzfristigFehler({ ...dauer, gehalt: s.monatsgehalt, vorher: e.kurzfristigVorher ?? [], grenze });
    return fehler ?? (s.pauschal === 25 ? pauschal25Fehler({ ...dauer, ...inDerBeschaeftigung(e, lohn, z, arbeitszeit) }) : null);
  }
  if (s.mehrfach?.nichtRechenbar) return s.mehrfach.nichtRechenbar;
  if (s.art === "minijob" && s.mehrfach?.pflicht) return `${s.mehrfach.text} Wähle „Sozialversicherungspflichtig beschäftigt“.`;
  const andere = s.mehrfach?.andere.reduce((summe, n) => summe + n, 0) ?? 0;
  if (s.art === "minijob" && andere > 0 && !s.minijob.rvBefreit && lohn + andere < 175_00) {
    return "Mehrere Minijobs mit zusammen weniger als 175 € teilen sich den Mindestbeitrag zur Rentenversicherung (§ 163 Abs. 8 SGB VI). Frag die Minijob-Zentrale nach der Aufteilung und lass den Monat extern abrechnen.";
  }
  if (s.pauschal === 25) return "Mit 25 % pauschal geht nur eine kurzfristige Beschäftigung (§ 40a Abs. 1 EStG).";
  if (s.pauschal === 20 && !(s.art === "beschaeftigt" && s.mehrfach?.pflicht && regelmaessigesEntgelt(s, e.regelmaessig) <= grenze)) {
    return "Mit 20 % pauschal geht nur ein Job bis zur Minijob-Grenze, der allein durch weitere Beschäftigungen versicherungspflichtig ist (§ 40a Abs. 2a EStG). Das trifft hier nicht zu: Trag die weiteren Beschäftigungen ein oder rechne nach den Steuermerkmalen (ELStAM) ab.";
  }
  return null;
}

/** Pauschale Lohnsteuer auf den ganzen Lohn; sie steht am ersten pauschal besteuerten Bestandteil */
export function mitPauschalerSteuer(e: LohnabrechnungEingabe, bestandteile: readonly Bestandteil[]): Bestandteil[] {
  const { pauschal } = e.stammdaten;
  if (!pauschal) return [...bestandteile];
  const erster = bestandteile.findIndex((b) => b.pauschalBesteuert);
  const betrag = bestandteile.filter((b) => b.pauschalBesteuert).reduce((s, b) => s + b.betrag, 0);
  const steuer = pauschaleSteuer(betrag, pauschal * 100, e.stammdaten, e.bundesland, e.kirchePauschal === "vereinfacht");
  return bestandteile.map((b, i) => (i === erster ? { ...b, pauschal: steuer } : b));
}

/** Abzug nach dem Netto, wenn die Person die pauschale Steuer selbst trägt; der Lohn bleibt derselbe (§ 40 Abs. 3 Satz 2 EStG) */
export function selbstGetragen(e: LohnabrechnungEingabe, pauschsteuer: Cents, bestandteile: readonly Bestandteil[]): Bestandteil[] {
  if (!e.stammdaten.pauschsteuerSelbst) return [];
  const summe = (p: Steuern | undefined) => (p ? p.lohnsteuer + p.soli + p.kirchensteuer : 0);
  const betrag = pauschsteuer + bestandteile.filter((b) => b.pauschalBesteuert).reduce((s, b) => s + summe(b.pauschal), 0);
  return betrag > 0 ? [nettoposten(PAUSCHSTEUER_SELBST, "Pauschale Lohnsteuer, selbst getragen", -betrag)] : [];
}
