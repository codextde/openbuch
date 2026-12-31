import {
  BESCHAEFTIGUNGSARTEN,
  BESCHAEFTIGUNGSGRUPPEN,
  datumDeutsch,
  formatEuro,
  formatHundredths,
  formatPercent,
  KONFESSIONEN,
  RENTENARTEN,
} from "@haben/core";
import type { LohnWerte } from "../../server/db/openbuch/lohn.ts";
import { wagenZusatzText } from "./fahrzeuge.ts";
import { wochenstunden } from "./mitarbeiter-zusatz.ts";
import { vorsorgeText, vwlListe } from "./vertraege.ts";

/* Lohndaten in Worten: welche sich zwischen zwei Fassungen geändert haben und wie sie heißen */

type Feld = { [K in keyof LohnWerte]: [name: string, wert: (w: LohnWerte[K]) => string] };

const jaNein = (w: boolean) => (w ? "ja" : "nein");
const text = (w: string) => w || "leer";
const zahl = (w: number) => w.toLocaleString("de-DE");
const STEUERKLASSEN = ["I", "II", "III", "IV", "V", "VI"];

/** Ersatzverfahren ohne Steuer-ID (§ 39c Abs. 1 EStG) */
export const OHNE_STEUER_ID: Record<LohnWerte["ohneSteuerId"], string> = {
  "": "noch nicht geklärt",
  klasse6: "Steuerklasse VI",
  voraussichtlich: "voraussichtliche Merkmale, höchstens drei Monate",
};

const FELDER: Feld = {
  art: ["Beschäftigung", (w) => BESCHAEFTIGUNGSARTEN[w]],
  monatsgehalt: ["Monatsgehalt", formatEuro],
  stundenlohn: ["Stundenlohn", (w) => (w === null ? "nein, festes Monatsgehalt" : formatEuro(w))],
  sonderzahlungen: ["Sonderzahlungen im Jahr", formatEuro],
  dienstwagen: [
    "Dienstwagen",
    (w) =>
      w
        ? `${formatEuro(w.listenpreis)} Listenpreis, ${zahl(w.entfernungKm)} km, ${w.bis ? `${datumDeutsch(w.ab)} bis ${datumDeutsch(w.bis)}` : `ab ${datumDeutsch(w.ab)}`}${wagenZusatzText(w)}`
        : "keiner",
  ],
  steuerklasse: ["Steuerklasse", (w) => STEUERKLASSEN[w - 1] ?? String(w)],
  faktor: ["Faktor", (w) => zahl(w / 1000)],
  kinderfreibetraege: ["Kinderfreibeträge", (w) => zahl(w / 1000)],
  konfession: ["Kirchensteuermerkmal", (w) => (w ? KONFESSIONEN[w] : "keine Kirchensteuer")],
  freibetrag: ["Freibetrag", formatEuro],
  hinzurechnung: ["Hinzurechnungsbetrag", formatEuro],
  freibetragJahr: ["Freibetrag im Jahr", formatEuro],
  hinzurechnungJahr: ["Hinzurechnungsbetrag im Jahr", formatEuro],
  ohneSteuerId: ["Ohne Steuer-ID", (w) => OHNE_STEUER_ID[w]],
  krankenversicherung: ["Krankenversicherung", (w) => w],
  kvFreiwillig: ["Freiwillig versichert", jaNein],
  krankenkasse: ["Krankenkasse", text],
  krankenkasseBetriebsnummer: ["Betriebsnummer der Krankenkasse", text],
  zusatzbeitrag: ["Zusatzbeitrag", formatPercent],
  pkvBasisbeitrag: ["Basisbeitrag der privaten Versicherung", formatEuro],
  pkvZuschuss: ["Zuschuss zur privaten Versicherung", formatEuro],
  pkvBeitragKv: ["Beitrag zur privaten Krankenversicherung", formatEuro],
  pkvBeitragPv: ["Beitrag zur privaten Pflegeversicherung", formatEuro],
  kinderlosenzuschlag: ["Zuschlag für Kinderlose", jaNein],
  kinderUnter25: ["Kinder unter 25", String],
  u1Satz: ["Umlage U1", (w) => (w === null ? "keine Teilnahme" : formatPercent(w))],
  u2Satz: ["Umlage U2", formatPercent],
  uebergangsbereich: ["Übergangsbereich", jaNein],
  rvBefreit: ["Von der Rentenversicherung befreit", jaNein],
  pauschsteuer: ["Pauschsteuer 2 %", jaNein],
  personengruppe: ["Personengruppe", text],
  beitragsgruppen: ["Beitragsgruppenschlüssel", text],
  schluesselNotiz: ["Grund für andere Schlüssel", text],
  taetigkeitsschluessel: ["Tätigkeitsschlüssel", text],
  statusfeststellung: ["Statusfeststellung", (w) => w || "noch nicht beantragt"],
  arbeitszeit: ["Arbeitszeit", (w) => (w.length ? `${formatHundredths(wochenstunden(w))} Stunden in der Woche` : "leer")],
  arbeitetFeiertags: ["Arbeitet an Feiertagen", jaNein],
  gruppe: ["Besondere Beschäftigung", (w) => (w ? BESCHAEFTIGUNGSGRUPPEN[w] : "keine")],
  kurzfristig: [
    "Kurzfristige Beschäftigung",
    (w) =>
      [
        w.berufsmaessig === "" ? "" : w.berufsmaessig === "ja" ? "berufsmäßig" : "nicht berufsmäßig",
        w.landwirtschaft && "Landwirtschaft",
        w.sofort && "sofort erforderlich",
      ]
        .filter(Boolean)
        .join(", ") || "keine Angaben",
  ],
  pauschal: ["Pauschale Lohnsteuer", (w) => (w === 0 ? "nein" : `${w} %`)],
  pauschsteuerSelbst: ["Pauschale Lohnsteuer selbst getragen", jaNein],
  rente: [
    "Rente",
    (w) =>
      `${w.art === "" ? "keine Angabe" : RENTENARTEN[w.art]}${w.verzichtAb ? `, Verzicht auf die Versicherungsfreiheit ab ${datumDeutsch(w.verzichtAb)}` : ""}`,
  ],
  versorgungswerk: [
    "Versorgungswerk",
    (w) =>
      w
        ? [
            w.name,
            w.mitgliedsnummer && `Mitglied ${w.mitgliedsnummer}`,
            w.firmenzahler ? `der Betrieb überweist${w.iban && ` an ${w.iban}`}` : "die Person überweist selbst",
          ]
            .filter(Boolean)
            .join(", ")
        : "keins",
  ],
  aktivrenteBestaetigt: ["Aktivrente bestätigt", jaNein],
  fahrraeder: [
    "Fahrräder",
    (w) =>
      w
        .map(
          (r) => `${r.bezeichnung || "Fahrrad"}, ${formatEuro(r.preis)}, ${r.zusaetzlich ? "zusätzlich zum Lohn" : `${formatEuro(r.umwandlung)} umgewandelt`}`,
        )
        .join("; ") || "keine",
  ],
  vorsorge: ["Betriebsrente", vorsorgeText],
  vwl: ["Vermögenswirksame Leistungen", vwlListe],
  kostenstelle: ["Kostenstelle", (w) => w || "keine"],
  urlaubstage: ["Urlaubstage", (w) => (w === null ? "leer" : zahl(w / 10))],
};

export interface Aenderung {
  name: string;
  vorher: string;
  nachher: string;
}

export function aenderungen(vorher: LohnWerte, nachher: LohnWerte): Aenderung[] {
  return (Object.keys(FELDER) as (keyof LohnWerte)[])
    .filter((k) => JSON.stringify(vorher[k] ?? null) !== JSON.stringify(nachher[k] ?? null))
    .map((k) => {
      const [name, wert] = FELDER[k] as [string, (w: LohnWerte[typeof k]) => string];
      return { name, vorher: wert(vorher[k]), nachher: wert(nachher[k]) };
    });
}
