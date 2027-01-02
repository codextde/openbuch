import { type Cents, formatDecimal, formatEuro } from "../../money.ts";
import { datumDeutsch } from "../../period.ts";
import { type Bonzeile, type Kassenbon, kassenZeit, TEST_BELEG } from "./bon.ts";
import { KASSEN_STEUERN, type KassenSteuerSumme } from "./steuern.ts";

/*
 * Ein abgeschlossener Kassentag als Blatt zum Abheften, aus dem, was gespeichert ist. Bildschirm und PDF setzen dieselben Zeilen
 * wie beim Kassenbeleg, 80 mm breit, damit es auch der Bondrucker druckt.
 */

interface Posten {
  name: string;
  betrag: Cents;
}

export interface Tagesabschluss {
  firma: Pick<Kassenbon["firma"], "name" | "strasse" | "plz" | "ort">;
  kasse: { name: string; seriennummer: string };
  zNummer: number;
  /** Kassentag; abgeschlossen wird er manchmal erst am nächsten */
  tag: string;
  erstelltAm: string;
  /** Erste und letzte Belegnummer */
  belege: { erster: number; letzter: number } | null;
  /** Verkäufe abzüglich ihrer Stornos */
  umsatz: { steuern: readonly KassenSteuerSumme[]; zahlungen: readonly Posten[] };
  bargeld: {
    anfang: Cents;
    /** Was bar hinein- und hinausging, ohne die Differenz vom Zählen */
    bewegungen: readonly Posten[];
    /** null = nicht gezählt */
    gezaehlt: Cents | null;
  };
  stornos: { anzahl: number; betrag: Cents };
  abbrueche: number;
  ohneSignatur: number;
  /** Seriennummern; nach einem Wechsel am selben Tag sind es zwei */
  tse: readonly string[];
  test: boolean;
}

const summe = (posten: readonly { betrag: Cents }[]): Cents => posten.reduce((bisher, { betrag }) => bisher + betrag, 0);

function umsatzZeilen({ steuern, zahlungen }: Tagesabschluss["umsatz"]): Bonzeile[] {
  return [
    ...(steuern.length > 0 ? [{ art: "text", text: "Umsatz nach Steuersatz", stil: "fett" } as const] : []),
    ...steuern.flatMap(({ steuer, brutto, netto, ust }): Bonzeile[] => [
      { art: "paar", links: KASSEN_STEUERN[steuer].label, rechts: formatDecimal(brutto) },
      ...(KASSEN_STEUERN[steuer].satz > 0
        ? [{ art: "paar", links: `   netto ${formatDecimal(netto)}, Umsatzsteuer`, rechts: formatDecimal(ust), stil: "klein" } as const]
        : []),
    ]),
    ...(zahlungen.length > 0 ? [{ art: "text", text: "Umsatz nach Zahlart", stil: "fett" } as const] : []),
    ...zahlungen.map(({ name, betrag }): Bonzeile => ({ art: "paar", links: name, rechts: formatDecimal(betrag) })),
    { art: "paar", links: "Umsatz", rechts: formatEuro(summe(zahlungen)), stil: "summe" },
  ];
}

function bargeldZeilen({ anfang, bewegungen, gezaehlt }: Tagesabschluss["bargeld"]): Bonzeile[] {
  const erwartet = anfang + summe(bewegungen);
  const differenz = gezaehlt === null ? null : gezaehlt - erwartet;
  const paar = (links: string, rechts: string): Bonzeile => ({ art: "paar", links, rechts });
  return [
    { art: "text", text: "Bargeld", stil: "fett" },
    paar("Am Anfang", formatDecimal(anfang)),
    ...bewegungen.map(({ name, betrag }) => paar(name, `${betrag > 0 ? "+" : ""}${formatDecimal(betrag)}`)),
    paar("Laut Kasse", formatDecimal(erwartet)),
    paar("Gezählt", gezaehlt === null ? "nicht gezählt" : formatDecimal(gezaehlt)),
    ...(differenz === null ? [] : [paar("Differenz", `${differenz > 0 ? "+" : ""}${formatDecimal(differenz)}`)]),
  ];
}

export function tagesabschlussZeilen(a: Tagesabschluss): Bonzeile[] {
  const strich: Bonzeile = { art: "strich" };
  const test: Bonzeile[] = a.test ? [{ art: "text", text: TEST_BELEG, stil: "titel" }] : [];
  const paar = (links: string, rechts: string): Bonzeile => ({ art: "paar", links, rechts });
  const klein = (text: string): Bonzeile => ({ art: "text", text, stil: "klein" });
  return [
    ...test,
    { art: "text", text: `Tagesabschluss ${a.zNummer}`, stil: "titel" },
    ...[a.firma.name, a.firma.strasse, `${a.firma.plz} ${a.firma.ort}`.trim()].filter(Boolean).map((text): Bonzeile => ({ art: "text", text, stil: "mitte" })),
    strich,
    paar("Kassentag", datumDeutsch(a.tag)),
    paar("Abgeschlossen", kassenZeit(a.erstelltAm)),
    paar("Kasse", a.kasse.name),
    ...(a.belege ? [paar("Belege", `${a.belege.erster} bis ${a.belege.letzter}`)] : []),
    strich,
    ...umsatzZeilen(a.umsatz),
    strich,
    ...bargeldZeilen(a.bargeld),
    strich,
    paar("Stornos", a.stornos.anzahl === 0 ? "0" : `${a.stornos.anzahl}, zusammen ${formatDecimal(a.stornos.betrag)}`),
    paar("Abgebrochene Verkäufe", String(a.abbrueche)),
    paar("Belege ohne Signatur der TSE", String(a.ohneSignatur)),
    strich,
    klein(`Seriennummer der Kasse ${a.kasse.seriennummer}`),
    ...a.tse.map((nummer) => klein(`Seriennummer der TSE ${nummer}`)),
    ...test,
  ];
}
