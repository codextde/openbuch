import { formatDecimal } from "@haben/core";
import type { Blatt } from "./blatt.ts";
import type { Grundlage } from "./lohn-vorlagen.ts";

/* Schreiben rund um den Lohn (docs/lohn-personalakte.md, docs/lohn-kurzarbeit.md, docs/lohn-elstam.md): Vereinbarung über Kurzarbeit und Bitte an das Finanzamt, die Firma als Arbeitgeber zu führen */

const LINIE = "______________________________";
const KURZ = "____________";

/** Zusatz zum Arbeitsvertrag; ohne Tarifvertrag und Betriebsrat braucht Kurzarbeit die Zustimmung jeder Person */
export function kurzarbeitVereinbarung({ firma, person: p, heute }: Grundlage): Blatt {
  const stunden = p && p.wochenstunden > 0 ? formatDecimal(p.wochenstunden) : KURZ;
  const para = (kopf: string, ...texte: string[]) => ({ kopf, text: texte.join(" ") });
  return {
    titel: "Vereinbarung über Kurzarbeit (Muster)",
    firma,
    stand: heute,
    einleitung: "Zusatz zum Arbeitsvertrag, in Betrieben ohne Betriebsrat und Tarifvertrag. Das Muster ersetzt keine Rechtsberatung.",
    angaben: [
      { name: "Arbeitgeber", wert: `${firma.name}, ${firma.strasse}, ${firma.plz} ${firma.ort}` },
      { name: "Beschäftigte Person", wert: p ? `${p.vorname} ${p.nachname}, ${p.strasse}, ${p.plz} ${p.ort}` : "" },
    ],
    abschnitte: [
      {
        titel: "Vereinbarung",
        punkte: [
          para(
            "1. Zeitraum und Grund",
            `Im Betrieb oder in der Abteilung ${LINIE} fehlt vorübergehend Arbeit. Deshalb gilt vom ${KURZ} bis längstens ${KURZ} Kurzarbeit. Reicht die Arbeit wieder, endet sie früher.`,
          ),
          para(
            "2. Arbeitszeit",
            `Die Arbeitszeit sinkt von ${stunden} auf ${KURZ} Stunden in der Woche. Gearbeitet wird an diesen Tagen und zu diesen Zeiten: ${LINIE}. Die Arbeit darf auch ganz ausfallen: ja / nein.`,
          ),
          para(
            "3. Ankündigung",
            `Beginn, Ende und jede Änderung der Arbeitszeit kündigt der Arbeitgeber mindestens ${KURZ} Kalendertage vorher in Textform an.`,
          ),
          para(
            "4. Lohn und Kurzarbeitergeld",
            "Der Lohn sinkt im Verhältnis der ausgefallenen Stunden. Der Arbeitgeber zeigt den Ausfall bei der Agentur für Arbeit an, beantragt das Kurzarbeitergeld und zahlt es mit dem Lohn aus. Besteht aus Gründen, die der Arbeitgeber zu vertreten hat, kein Anspruch auf Kurzarbeitergeld, bleibt es beim vollen Lohn.",
          ),
          para(
            "5. Überstunden und Urlaub",
            "Guthaben auf dem Arbeitszeitkonto und übriger Urlaub werden vor der Kurzarbeit genommen, soweit das Gesetz es verlangt und Urlaubswünsche nicht entgegenstehen (§ 96 Abs. 4 SGB III). Für Urlaubstage in der Kurzarbeit gibt es den vollen Lohn.",
          ),
          para(
            "6. Nebentätigkeit",
            "Wer während der Kurzarbeit eine weitere Beschäftigung beginnt, sagt es sofort. Der Lohn daraus mindert das Kurzarbeitergeld (§ 106 Abs. 3 SGB III).",
          ),
          para(
            "7. Übriges",
            "Im Übrigen gilt der Arbeitsvertrag weiter. Nach dem Ende der Kurzarbeit gilt wieder die bisherige Arbeitszeit mit dem bisherigen Lohn.",
          ),
        ],
      },
    ],
    unterschrift: ["Ort, Datum, Arbeitgeber", "Ort, Datum, beschäftigte Person"],
  };
}

/** Ohne das Arbeitgebersignal zur Steuernummer weist die ELStAM-Datenbank die Anmeldung von Beschäftigten zurück */
export function arbeitgebersignal({ firma, betrieb, heute }: Grundlage): Blatt {
  return {
    titel: "Arbeitgebersignal für ELStAM",
    firma,
    stand: heute,
    angaben: [
      { name: "An", wert: betrieb.finanzamt || "Finanzamt" },
      { name: "Unsere Steuernummer", wert: betrieb.steuernummer },
      { name: "Rückfragen an", wert: [betrieb.ansprechpartner, betrieb.telefon].filter(Boolean).join(", ") },
    ],
    abschnitte: [
      {
        titel: "Bitte speichern Sie uns als Arbeitgeber",
        punkte: [
          {
            text: "Guten Tag, wir beschäftigen Arbeitnehmer und melden Lohnsteuer unter der oben genannten Steuernummer an. Bitte setzen Sie dafür das Arbeitgebersignal, damit wir unsere Beschäftigten bei der ELStAM-Datenbank anmelden und ihre Lohnsteuerabzugsmerkmale abrufen können (§ 39e Abs. 4 EStG).",
          },
          { text: "Bitte teilen Sie uns kurz mit, wenn das Signal gesetzt ist oder Ihnen dafür noch Angaben fehlen. Vielen Dank." },
        ],
        felder: [
          { name: "Erster Monat mit Lohn" },
          { name: "Zahl der Beschäftigten" },
          { name: "Anmeldung der Lohnsteuer", auswahl: ["monatlich", "vierteljährlich", "jährlich"] },
        ],
      },
    ],
    unterschrift: ["Ort, Datum", "Unterschrift"],
  };
}
