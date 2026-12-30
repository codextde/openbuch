import { SONDERBETRIEB_UNTERARTEN, type VerguetungUnterart } from "../gbr.ts";
import type { Kontenrahmen } from "../posting.ts";
import { GESELLSCHAFTERKONTEN, type Kapitalkonto, KAPITALKONTEN, MITUNTERNEHMER_KONTEN, VERWENDUNG } from "./gesellschafterkonten.ts";

/** Bezeichnungen der Konten, die nur Personengesellschaften bebuchen, für Journal, Saldenliste und Kontennachweis */
export const GESELLSCHAFTER_KONTO_NAMEN: Record<Kontenrahmen, Readonly<Record<string, string>>> = { SKR03: kontoNamen("SKR03"), SKR04: kontoNamen("SKR04") };

function kontoNamen(kontenrahmen: Kontenrahmen): Record<string, string> {
  const namen: Record<string, string> = {};
  for (const [rolle, zusatz] of [
    ["vollhafter", ""],
    ["teilhafter", " Kommanditist"],
  ] as const) {
    const konten = GESELLSCHAFTERKONTEN[kontenrahmen][rolle];
    for (const art of Object.keys(KAPITALKONTEN) as Kapitalkonto[]) {
      const name = `${KAPITALKONTEN[art][rolle]}${rolle === "teilhafter" && art !== "fest" ? zusatz : ""}`;
      namen[konten[art]] = name;
      namen[konten.anteil[art]] = `Ergebnisanteil: ${name}`;
    }
    namen[konten.entnahme] = `Privatentnahmen${zusatz}`;
    namen[konten.einlage] = `Privateinlagen${zusatz}`;
    namen[konten.ausstehend] = `Ausstehende Einlage${zusatz}, eingefordert`;
    namen[konten.nichtEingefordert] = `Ausstehende Einlage${zusatz}, nicht eingefordert`;
    for (const verwendung of Object.values(VERWENDUNG)) namen[verwendung[rolle]] = `Ergebnisverwendung${zusatz}: ${verwendung.label}`;
  }
  for (const [art, konto] of Object.entries(MITUNTERNEHMER_KONTEN[kontenrahmen]) as [VerguetungUnterart, string][])
    namen[konto] = `Vergütung an Mitunternehmer: ${SONDERBETRIEB_UNTERARTEN[art]}`;
  return namen;
}
