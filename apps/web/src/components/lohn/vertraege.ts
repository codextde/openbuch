import { datumDeutsch, formatEuro, formatPercent, isValidIban, type LohnVorsorge, type LohnVwl, VORSORGE_WEGE, vwlText, zuschussBetrag } from "@haben/core";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import type { MitarbeiterWerte } from "../mitarbeiter-pruefung.ts";

/* Betriebsrente und vermögenswirksame Leistungen im Mitarbeiterformular: Werte und Prüfung; die Felder stehen in Vertraege.tsx */

type Vorsorgefeld = "Anbieter" | "Ab" | "Bis" | "Firma" | "Umwandlung" | "Zuschuss" | "Iban";
type Vwlfeld = "Institut" | "Ab" | "Bis" | "Betrag" | "Firma" | "Iban";
export type VertragFeld = `vorsorge${Vorsorgefeld}${number}` | `vwl${Vwlfeld}${number}`;

export const ABSTAENDE: Record<LohnVorsorge["abstand"], string> = { 1: "Jeden Monat", 3: "Alle drei Monate", 6: "Jedes halbe Jahr", 12: "Einmal im Jahr" };

export const neueVorsorge = (): LohnVorsorge => ({
  ...{ id: crypto.randomUUID(), weg: "direktversicherung", anbieter: "", vertragsnummer: "", ab: "", bis: null, abstand: 1 },
  ...{ umwandlung: 0, einmalzahlung: false, zuschuss: 1500, arbeitgeber: 0, foerderung: false, beitrag2016: 0 },
  ...{ ruht: false, lastschrift: false, iban: "", zweck: "" },
});
export const neueVwl = (): LohnVwl => ({
  ...{ id: crypto.randomUUID(), institut: "", vertragsnummer: "", ab: "", bis: null, betrag: 40_00, arbeitgeber: 0 },
  ...{ ruht: false, lastschrift: false, iban: "", zweck: "" },
});

const iban = (wert: string) => (wert.trim() === "" || isValidIban(wert) ? null : "Trag eine gültige IBAN ein, oder lass das Feld leer.");
const ende = (v: { ab: string; bis: string | null }) => (v.bis && v.bis < v.ab ? "Wähle einen Tag ab dem ersten Beitrag." : null);

const vorsorgePruefen = (v: LohnVorsorge, i: number): Partial<FieldErrors<VertragFeld>> => ({
  [`vorsorgeAnbieter${i}`]: v.anbieter.trim() ? null : "Trag die Versicherung oder Kasse ein.",
  [`vorsorgeAb${i}`]: v.ab ? null : "Wähle den Tag des ersten Beitrags.",
  [`vorsorgeBis${i}`]: ende(v),
  [`vorsorgeFirma${i}`]:
    v.arbeitgeber + v.umwandlung === 0
      ? "Trag einen Beitrag der Firma oder eine Umwandlung ein."
      : v.foerderung && v.arbeitgeber === 0
        ? "Den Förderbetrag gibt es nur auf einen Beitrag der Firma."
        : null,
  [`vorsorgeZuschuss${i}`]: v.zuschuss < 0 || v.zuschuss > 10_000 ? "Trag einen Satz von 0 bis 100 ein, etwa 15." : null,
  [`vorsorgeIban${i}`]: v.lastschrift ? null : iban(v.iban),
});

const vwlPruefen = (v: LohnVwl, i: number): Partial<FieldErrors<VertragFeld>> => ({
  [`vwlInstitut${i}`]: v.institut.trim() ? null : "Trag das Institut ein.",
  [`vwlAb${i}`]: v.ab ? null : "Wähle den Tag des ersten Beitrags.",
  [`vwlBis${i}`]: ende(v),
  [`vwlBetrag${i}`]: v.betrag > 0 ? null : "Trag den Betrag im Monat ein, etwa 40,00.",
  [`vwlFirma${i}`]: v.arbeitgeber > v.betrag ? "Höchstens so viel wie der ganze Betrag." : null,
  [`vwlIban${i}`]: v.lastschrift ? null : iban(v.iban),
});

export const vertraegePruefen = (w: Pick<MitarbeiterWerte, "vorsorge" | "vwl">): Partial<FieldErrors<VertragFeld>> =>
  Object.assign({}, ...w.vorsorge.map(vorsorgePruefen), ...w.vwl.map(vwlPruefen));

/** Verträge, wie sie zusammenpassen: Ohne Umwandlung zählt keine Einmalzahlung, ohne Förderbetrag nicht das Jahr 2016 */
export const vertraegeLesen = (w: Pick<MitarbeiterWerte, "vorsorge" | "vwl">): Pick<MitarbeiterWerte, "vorsorge" | "vwl"> => ({
  vorsorge: w.vorsorge.map((v) => ({ ...v, einmalzahlung: v.umwandlung > 0 && v.einmalzahlung, beitrag2016: v.foerderung ? v.beitrag2016 : 0 })),
  vwl: w.vwl,
});

/** Was an den Anbieter geht: „100,00 € aus dem Lohn, 15,00 € Zuschuss“ */
export const vorsorgeTeile = (v: LohnVorsorge): string =>
  [
    v.arbeitgeber > 0 && `${formatEuro(v.arbeitgeber)} von der Firma`,
    v.umwandlung > 0 && `${formatEuro(v.umwandlung)} aus ${v.einmalzahlung ? "einer Einmalzahlung" : "dem Lohn"}`,
    v.umwandlung > 0 && v.zuschuss > 0 && `${formatEuro(zuschussBetrag(v))} Zuschuss`,
  ]
    .filter(Boolean)
    .join(", ");

/** Bankverbindung und Lastschrift stehen dabei, damit auch ihre Änderung zu sehen ist */
const zahlungText = (v: Pick<LohnVwl, "vertragsnummer" | "lastschrift" | "iban" | "zweck" | "ruht" | "ab" | "bis">) => [
  v.vertragsnummer && `Vertrag ${v.vertragsnummer}`,
  v.ab && (v.bis ? `${datumDeutsch(v.ab)} bis ${datumDeutsch(v.bis)}` : `ab ${datumDeutsch(v.ab)}`),
  v.lastschrift ? "Lastschrift" : v.iban && `an ${v.iban}`,
  v.zweck && `„${v.zweck}“`,
  v.ruht && "ruht",
];

export const vorsorgeText = (w: readonly LohnVorsorge[]): string =>
  w
    .map((v) => {
      const zusatz = [v.umwandlung > 0 && v.zuschuss !== 1500 && `Zuschuss ${formatPercent(v.zuschuss)}`, v.foerderung && "Förderbetrag"];
      return [`${VORSORGE_WEGE[v.weg]} ${v.anbieter}: ${vorsorgeTeile(v)}`, ABSTAENDE[v.abstand].toLowerCase(), ...zusatz, ...zahlungText(v)]
        .filter(Boolean)
        .join(", ");
    })
    .join("; ") || "keine";

export const vwlListe = (w: readonly LohnVwl[]): string =>
  w.map((v) => [`${v.institut}: ${vwlText(v)}`, ...zahlungText(v)].filter(Boolean).join(", ")).join("; ") || "keine";
