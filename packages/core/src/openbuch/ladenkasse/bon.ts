import { formatQuantityWithUnit, type Millis } from "../../invoice.ts";
import { type Cents, formatDecimal, formatEuro } from "../../money.ts";
import { TSE_ABBRUCH_DATEN, tseQrText, type TseSignatur, tseZeit } from "./belegdaten.ts";
import { KASSEN_STEUERN, type KassenSteuer, type KassenSteuerSumme } from "./steuern.ts";

/*
 * Inhalt eines Kassenbelegs nach § 6 KassenSichV, als Zeilen für 80 mm breites Papier. Bildschirm und PDF setzen
 * dieselben Zeilen, damit nirgends eine Pflichtangabe fehlt.
 */

export type KassenVorgangArt = "verkauf" | "storno" | "rechnung" | "bewegung" | "differenz";

export interface KassenbonPosition {
  text: string;
  menge: Millis;
  einheit: string;
  einzelpreis: Cents;
  betrag: Cents;
  steuer: KassenSteuer;
}

export interface Kassenbon {
  firma: { name: string; strasse: string; plz: string; ort: string; steuernummer: string; ustId: string };
  kasse: { name: string; seriennummer: string; fusszeile: string };
  art: KassenVorgangArt;
  abgebrochen: boolean;
  /** Fortlaufende Nummer der Kasse */
  nummer: number;
  /** Nummer des Tagesabschlusses, zu dem der Beleg gehört */
  zNummer: number;
  /** Zeiten der Kasse; bei ausgefallener TSE sind sie die einzigen */
  beginn: string;
  ende: string;
  positionen: readonly KassenbonPosition[];
  steuern: readonly KassenSteuerSumme[];
  summe: Cents;
  zahlungen: readonly { name: string; betrag: Cents }[];
  /** Was der Kunde bar gegeben hat; null ohne Angabe */
  gegeben: Cents | null;
  /** null, solange die Sicherheitseinrichtung ausgefallen war */
  tse: (TseSignatur & { seriennummer: string }) | null;
  /** Beleg, den dieser storniert */
  storniert: { nummer: number; ende: string } | null;
  /** Rechnung, die hier bar bezahlt wurde */
  rechnung: string | null;
  /** Aus einer TEST-TSE: kein Beleg über einen Verkauf */
  test: boolean;
}

export type Bonzeile =
  | { art: "text"; text: string; stil?: "titel" | "fett" | "mitte" | "klein" }
  | { art: "paar"; links: string; rechts: string; stil?: "summe" | "klein" }
  | { art: "strich" }
  | { art: "qr"; daten: string };

const TITEL: Record<KassenVorgangArt, string> = {
  verkauf: "Kassenbeleg",
  storno: "Storno",
  rechnung: "Zahlung einer Rechnung",
  bewegung: "Kassenbewegung",
  differenz: "Kassendifferenz",
};

export const TEST_BELEG = "TEST, kein Beleg";
export const TSE_AUSFALL_TEXT = "Technische Sicherheitseinrichtung ausgefallen";

const zeitformat = new Intl.DateTimeFormat("de-DE", { timeZone: "Europe/Berlin", dateStyle: "medium", timeStyle: "medium" });
/** „04.01.2027, 10:30:12“ in deutscher Zeit */
export const kassenZeit = (zeit: string | Date): string => zeitformat.format(new Date(zeit));

/** Gleiche Artikel in einer Zeile: dreimal gescannt steht einmal „3 Stk“ auf dem Beleg */
export function bonPositionenZusammen<P extends KassenbonPosition>(positionen: readonly P[]): P[] {
  const schluessel = (p: P) => JSON.stringify([p.text, p.einheit, p.einzelpreis, p.steuer]);
  const gruppen = new Map<string, P>();
  for (const p of positionen) {
    const bisher = gruppen.get(schluessel(p));
    gruppen.set(schluessel(p), bisher ? { ...bisher, menge: bisher.menge + p.menge, betrag: bisher.betrag + p.betrag } : p);
  }
  return [...gruppen.values()];
}

/** Zu jeder Ware gehört ihre Menge, auch die Eins (§ 6 Satz 1 Nr. 3 KassenSichV); eine Zahlung oder Bewegung hat keine */
function positionsZeilen(p: KassenbonPosition, verkauf: boolean): Bonzeile[] {
  const zeichen = KASSEN_STEUERN[p.steuer].zeichen;
  const betrag = `${formatDecimal(p.betrag)}${zeichen ? ` ${zeichen}` : ""}`;
  const menge: Bonzeile[] =
    verkauf && p.steuer !== "nicht_steuerbar"
      ? [{ art: "text", text: `   ${formatQuantityWithUnit(p.menge, p.einheit)} × ${formatDecimal(p.einzelpreis)}`, stil: "klein" }]
      : [];
  return [{ art: "paar", links: p.text, rechts: betrag }, ...menge];
}

const HINWEIS: Partial<Record<KassenSteuer, string>> = {
  kleinunternehmer: "Steuerfrei für Kleinunternehmer (§ 19 UStG)",
  steuerfrei: "Steuerfrei nach § 4 UStG",
};

function steuerZeilen({ art, rechnung, steuern }: Kassenbon): Bonzeile[] {
  if (rechnung !== null) return [{ art: "text", text: "Die Umsatzsteuer steht auf der Rechnung.", stil: "klein" }];
  if (art === "bewegung" || art === "differenz") return [];
  return steuern.flatMap(({ steuer, brutto, netto, ust }): Bonzeile[] => {
    const { zeichen, label } = KASSEN_STEUERN[steuer];
    const hinweis = HINWEIS[steuer];
    if (hinweis) return [{ art: "paar", links: `${zeichen} ${hinweis}`, rechts: formatDecimal(brutto), stil: "klein" }];
    return [
      { art: "paar", links: `${zeichen} Umsatzsteuer ${label}`, rechts: formatDecimal(ust), stil: "klein" },
      { art: "paar", links: `   netto ${formatDecimal(netto)}, brutto`, rechts: formatDecimal(brutto), stil: "klein" },
    ];
  });
}

function zahlungsZeilen({ zahlungen, gegeben }: Kassenbon): Bonzeile[] {
  const bar = zahlungen.find((z) => z.name === "Bar");
  const wechselgeld: Bonzeile[] =
    bar && gegeben !== null && gegeben > bar.betrag
      ? [
          { art: "paar", links: "Gegeben", rechts: formatDecimal(gegeben) },
          { art: "paar", links: "Rückgeld", rechts: formatDecimal(gegeben - bar.betrag) },
        ]
      : [];
  return [...zahlungen.map((z): Bonzeile => ({ art: "paar", links: z.name, rechts: formatDecimal(z.betrag) })), ...wechselgeld];
}

/** Angaben der TSE unverändert und dazu der QR-Code; bei einem Ausfall steht stattdessen der Hinweis darauf */
function tseZeilen({ tse, kasse, beginn, ende }: Kassenbon): Bonzeile[] {
  const klein = (text: string): Bonzeile => ({ art: "text", text, stil: "klein" });
  if (!tse)
    return [
      { art: "text", text: TSE_AUSFALL_TEXT, stil: "fett" },
      klein(`Kasse ${kasse.seriennummer}`),
      klein(`Beginn ${kassenZeit(beginn)}`),
      klein(`Ende ${kassenZeit(ende)} (Zeiten der Kasse)`),
    ];
  return [
    { art: "qr", daten: tseQrText(tse) },
    klein(`Kasse ${kasse.seriennummer}`),
    klein(`TSE ${tse.seriennummer}`),
    klein(`TSE-Transaktion ${tse.transaktion}, Signaturzähler ${tse.zaehler}`),
    klein(`TSE-Start ${tseZeit(tse.start)}`),
    klein(`TSE-Stopp ${tseZeit(tse.ende)}`),
    klein(`Prüfwert ${tse.signatur}`),
  ];
}

export function kassenbonZeilen(bon: Kassenbon): Bonzeile[] {
  const { firma, kasse } = bon;
  const strich: Bonzeile = { art: "strich" };
  const test: Bonzeile[] = bon.test ? [{ art: "text", text: TEST_BELEG, stil: "titel" }] : [];
  const mitte = (text: string): Bonzeile[] => (text.trim() ? [{ art: "text", text: text.trim(), stil: "mitte" }] : []);
  const bezug: Bonzeile[] = [
    ...(bon.storniert ? [{ art: "text", text: `Zu Beleg ${bon.storniert.nummer} vom ${kassenZeit(bon.storniert.ende)}` } as const] : []),
    ...(bon.rechnung === null ? [] : [{ art: "text", text: `Rechnung ${bon.rechnung}` } as const]),
  ];
  const inhalt: Bonzeile[] = bon.abgebrochen
    ? [{ art: "text", text: "Vorgang abgebrochen, nichts verkauft" }]
    : [
        ...bonPositionenZusammen(bon.positionen).flatMap((p) => positionsZeilen(p, bon.rechnung === null)),
        strich,
        { art: "paar", links: "Summe", rechts: formatEuro(bon.summe), stil: "summe" },
        ...zahlungsZeilen(bon),
        ...steuerZeilen(bon),
      ];
  return [
    ...test,
    { art: "text", text: firma.name, stil: "titel" },
    ...mitte(firma.strasse),
    ...mitte(`${firma.plz} ${firma.ort}`),
    ...mitte(firma.ustId ? `USt-IdNr. ${firma.ustId}` : firma.steuernummer ? `Steuernummer ${firma.steuernummer}` : ""),
    strich,
    { art: "paar", links: `${bon.art === "rechnung" && bon.summe < 0 ? "Erstattung" : TITEL[bon.art]} ${bon.nummer}`, rechts: kassenZeit(bon.ende) },
    { art: "paar", links: kasse.name, rechts: `Abschluss ${bon.zNummer}`, stil: "klein" },
    ...bezug,
    strich,
    ...inhalt,
    strich,
    ...tseZeilen(bon),
    ...mitte(kasse.fusszeile),
    ...test,
  ];
}

/** Steht ein Ende ohne Verkauf im Datensatz? */
export const istAbbruch = (vorgangsdaten: string): boolean => vorgangsdaten === TSE_ABBRUCH_DATEN;

/** Ab dieser Summe ist der Beleg keine Kleinbetragsrechnung mehr (§ 33 UStDV) */
const KLEINBETRAG: Cents = 250_00;

/** Hinweis für einen Kunden, der die Vorsteuer abziehen will; null, wenn der Beleg dafür reicht */
export const kleinbetragHinweis = (bon: Pick<Kassenbon, "art" | "summe" | "abgebrochen">): string | null =>
  bon.art === "verkauf" && !bon.abgebrochen && bon.summe > KLEINBETRAG
    ? "Über 250 € reicht der Beleg nicht für den Vorsteuerabzug. Braucht der Kunde eine Rechnung, storniere den Verkauf und schreibe sie ihm."
    : null;
