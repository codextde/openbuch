import { VERRECHNUNG } from "../lohnarten.ts";
import { type Cents, formatEuro } from "../money.ts";
import { pfaendungsfrei } from "../pfaendung.ts";
import { nettoposten, vorschussVerrechnen } from "./posten.ts";
import type { Bestandteil, OffeneLohnkorrektur } from "./typen.ts";

/*
 * Verrechnung mit der Auszahlung: Unterschiede aus korrigierten Monaten und offener Vorschuss. Eine Nachzahlung kommt ganz
 * dazu, eine Überzahlung geht nur so weit ab, wie Lohn da ist; der Rest bleibt für den nächsten Monat offen.
 */

function korrekturenVerrechnen(auszahlung: Cents, korrekturen: readonly OffeneLohnkorrektur[]): { auszahlung: Cents; posten: Bestandteil[] } {
  // Nachzahlungen zuerst, sie vergrößern, was sich abziehen lässt
  const reihe = [...korrekturen.filter((k) => k.offen > 0), ...korrekturen.filter((k) => k.offen < 0)];
  return reihe.reduce(
    (stand, k) => {
      const betrag = k.offen > 0 ? k.offen : -Math.min(-k.offen, Math.max(stand.auszahlung, 0));
      if (betrag !== 0) stand.posten.push({ ...nettoposten(VERRECHNUNG.korrektur, k.bezeichnung, betrag), korrektur: k.id });
      return { auszahlung: stand.auszahlung + betrag, posten: stand.posten };
    },
    { auszahlung, posten: [] as Bestandteil[] },
  );
}

/** Auszahlung nach Korrekturen und Vorschuss mit den Zeilen dafür */
export function verrechnen(nachNetto: Cents, korrekturen: readonly OffeneLohnkorrektur[], vorschussOffen: Cents): { auszahlung: Cents; posten: Bestandteil[] } {
  const k = korrekturenVerrechnen(nachNetto, korrekturen);
  const v = vorschussVerrechnen(k.auszahlung, vorschussOffen);
  return { auszahlung: v.auszahlung, posten: [...k.posten, ...v.posten] };
}

/** Drückt die Verrechnung den Lohn unter den pfändungsfreien Betrag, ist sie nur eingeschränkt erlaubt; ohne Unterhaltspflichten gerechnet */
export function pfaendungsHinweis(
  { netto, sachbezug, auszahlung, ersatz }: { netto: Cents; sachbezug: Cents; auszahlung: Cents; ersatz: readonly Bestandteil[] },
  posten: readonly Bestandteil[],
  jahr: number,
  monat: number,
): string[] {
  const abzug = -posten.filter((p) => p.betrag < 0).reduce((s, p) => s + p.betrag, 0);
  const gesamt = pfaendungsfrei(netto, 0, jahr, monat);
  if (abzug === 0 || gesamt === null) return [];
  // Ein Sachbezug wie der Dienstwagen deckt den unpfändbaren Betrag zuerst (§ 850e Nr. 3 ZPO)
  // Kurzarbeitergeld ist kein Lohn: Zusammengerechnet wird nur auf Beschluss des Gerichts (§ 850e Nr. 2a ZPO), sonst bleibt es ganz
  const leistung = ersatz.reduce((s, p) => s + p.betrag, 0);
  const frei = Math.max(gesamt - sachbezug, 0) + leistung;
  if (auszahlung >= frei) return [];
  return [
    `Nach der Verrechnung von ${formatEuro(abzug)} bleiben ${formatEuro(auszahlung)}. Mindestens ${formatEuro(frei)} ${leistung > 0 ? "mit dem Kurzarbeitergeld" : "vom Netto"} sind unpfändbar, mit Unterhaltspflichten mehr (§ 850c ZPO). Eine Überzahlung darf die Firma nur vom Teil darüber abziehen (§ 394 BGB); einen Vorschuss verrechnest du besser in Raten.`,
  ];
}
