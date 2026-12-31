import { nachRegelaltersgrenze, regelaltersgrenze } from "../lohnabrechnung/alter.ts";
import { freigestellt } from "../lohnabrechnung/ausland.ts";
import { monatsgrenzen } from "../lohnabrechnung/kalender.ts";
import { pauschalBesteuert } from "../lohnabrechnung/pauschal.ts";
import type { Bestandteil, LohnabrechnungEingabe } from "../lohnabrechnung/typen.ts";
import type { Abrechnungszeitraum } from "../lohnabrechnung/zeitraum.ts";
import { type Cents, formatEuro } from "../money.ts";

/*
 * Aktivrente (§ 3 Nr. 21 EStG, ab 2026): Ab dem Monat nach der Regelaltersgrenze sind im Monat bis zu 2.000 € Lohn steuerfrei, mit oder ohne
 * Rente, wenn der Arbeitgeber Beiträge zur Rentenversicherung zahlt. Beiträge bleiben unverändert. Einzelheiten: FAQ des BMF zur
 * Aktivrente, Stand 25.6.2026. Der Programmablaufplan kennt sie nicht, der Lohn geht gemindert hinein.
 */

/** 24.000 € im Jahr, ein Zwölftel je Monat; Reste gehen nicht in andere Monate (FAQ II 6) */
export const AKTIVRENTE_JE_MONAT: Cents = 2000_00;
const AB_JAHR = 2026;

type Eingabe = Pick<LohnabrechnungEingabe, "jahr" | "monat" | "stammdaten" | "geburtsdatum">;

const berechtigt = ({ jahr, monat, stammdaten: s, geburtsdatum }: Eingabe): boolean =>
  jahr >= AB_JAHR &&
  s.art === "beschaeftigt" &&
  !pauschalBesteuert(s) &&
  !freigestellt(s) &&
  s.versicherung?.rv !== "frei" &&
  geburtsdatum !== undefined &&
  nachRegelaltersgrenze(geburtsdatum, jahr, monat);

/** In Klasse VI nur mit Bestätigung, dass kein anderes Dienstverhältnis sie nutzt (§ 39b Abs. 2 EStG, FAQ II 3) */
export const aktivrenteGilt = (e: Eingabe): boolean => berechtigt(e) && (e.stammdaten.steuerklasse !== 6 || Boolean(e.stammdaten.aktivrenteBestaetigt));

/** Im Teilmonat je Kalendertag ein Dreißigstel; nach einem Eintritt ganz, wenn die Person bestätigt, dass sie im Monat noch nichts genutzt hat (FAQ II 4a) */
function grenze({ stammdaten: s, jahr, monat }: Eingabe, z: Abrechnungszeitraum): Cents {
  if (!z.teilmonat && z.tage > 0) return AKTIVRENTE_JE_MONAT;
  const neu = z.von === s.eintritt && z.bis === monatsgrenzen(jahr, monat).letzter;
  if (neu && s.aktivrenteBestaetigt) return AKTIVRENTE_JE_MONAT;
  return Math.round((AKTIVRENTE_JE_MONAT * Math.min(z.tage, 30)) / 30);
}

export interface AktivrenteImMonat {
  laufend: Cents;
  einmalig: Cents;
  hinweise: string[];
}

/**
 * Steuerfreier Teil des laufenden Lohns und von Einmaligem ohne Abfindungen. Einmaliges ist nur frei, soweit es auf Zeiten nach der
 * Regelaltersgrenze entfällt (FAQ II 5). Wird sie erst in diesem Jahr erreicht, ist das hier nicht zu erkennen: Dann bleibt es ganz
 * steuerpflichtig, und die Person holt sich den Rest mit der Steuererklärung.
 */
export function aktivrente(e: Eingabe, lohn: { laufend: Cents; einmalig: Cents }, z: Abrechnungszeitraum): AktivrenteImMonat {
  if (!berechtigt(e)) return { laufend: 0, einmalig: 0, hinweise: [] };
  if (!aktivrenteGilt(e)) {
    const text =
      "Steuerklasse VI: Bis zu 2.000 € im Monat sind mit der Aktivrente nur steuerfrei, wenn die Person bestätigt, dass kein anderer Arbeitgeber sie berücksichtigt (§ 3 Nr. 21 EStG). Trag die Bestätigung bei der Person ein.";
    return { laufend: 0, einmalig: 0, hinweise: [text] };
  }
  const hoechstens = grenze(e, z);
  const laufend = Math.max(Math.min(lohn.laufend, hoechstens), 0);
  const erreichtDavor = regelaltersgrenze(e.geburtsdatum!) < `${e.jahr}-01-01`;
  const einmalig = erreichtDavor ? Math.max(Math.min(lohn.einmalig, hoechstens - laufend), 0) : 0;
  return {
    laufend,
    einmalig,
    hinweise: [
      ...(laufend + einmalig > 0
        ? [`Aktivrente: ${formatEuro(laufend + einmalig)} sind steuerfrei (§ 3 Nr. 21 EStG). Beiträge fallen aus dem ganzen Lohn an.`]
        : []),
      ...(lohn.einmalig > 0 && !erreichtDavor && laufend < hoechstens
        ? [
            "Die Einmalzahlung ist ganz versteuert, weil die Person die Regelaltersgrenze erst in diesem Jahr erreicht hat und nur der Teil für die Zeit danach steuerfrei wäre. Den Rest bekommt sie mit der Steuererklärung.",
          ]
        : []),
      ...(hoechstens < AKTIVRENTE_JE_MONAT && z.von === e.stammdaten.eintritt
        ? [
            `Im Monat des Eintritts sind nur ${formatEuro(hoechstens)} steuerfrei. Bestätigt die Person schriftlich, dass sie die Aktivrente in diesem Monat noch nicht genutzt hat, sind es 2.000 €; trag das bei der Person ein.`,
          ]
        : []),
    ],
  };
}

/** Vermerkt an den Bestandteilen, was davon steuerfrei ist */
export function mitAktivrente(bestandteile: readonly Bestandteil[], frei: Pick<AktivrenteImMonat, "laufend" | "einmalig">): Bestandteil[] {
  const rest = { laufend: frei.laufend, einmalig: frei.einmalig };
  return bestandteile.map((b) => {
    const art = b.laufend ? "laufend" : "einmalig";
    const betrag = b.steuerpflichtig && b.lohnart !== "abfindung" ? Math.min(Math.max(b.betrag, 0), rest[art]) : 0;
    rest[art] -= betrag;
    return betrag > 0 ? { ...b, aktivrente: betrag } : b;
  });
}

/** Als Aktivrente steuerfreier Lohn einer Abrechnung */
export const aktivrenteAus = (bestandteile: readonly Bestandteil[]): Cents => bestandteile.reduce((s, b) => s + (b.aktivrente ?? 0), 0);
