import { ibanProblem } from "@haben/core";
import { COUNTRY_CODES, CURRENCY_CODES, UNIT_CODES } from "@speicherstadt/einvoice/code-lists";
import { datum, nachkommastellen, suche, wert } from "./e-rechnung-baum.ts";
import type { Befund, Rechnungsfall } from "./e-rechnung-pruefung.ts";

/* Codes und Schreibweisen: BR-CL, BR-DEC, BR-CO-09 und die deutschen Zusätze (BR-DE) */

const FORMAT = "Die Beträge betrifft das nicht. Sag dem Lieferanten Bescheid, damit sein Programm den richtigen Code schreibt.";

const befund = (b: Pick<Befund, "regel" | "feld" | "wert" | "text"> & Partial<Befund>): Befund => ({
  stufe: "fehler",
  gruppe: "codes",
  tun: FORMAT,
  vorsteuer: false,
  ...b,
});

/** BT-3 aus UNTDID 1001, soweit EN 16931 die Codes für Rechnungen und Gutschriften zulässt */
const RECHNUNGSARTEN = new Set(
  "71 80 81 82 83 84 102 130 202 203 204 211 218 219 261 262 295 296 308 325 326 331 380 381 382 383 384 385 386 387 388 389 390 393 394 395 396 420 456 457 458 471 472 473 500 501 502 503 527 532 553 575 623 633 751 780 817 870 875 876 877 935".split(
    " ",
  ),
);
/** BR-DE-17: was die XRechnung davon zulässt */
const RECHNUNGSARTEN_XR = new Set("326 380 381 384 389 875 876 877".split(" "));
const KATEGORIEN = new Set("S Z E AE K G O L M".split(" "));
const SKONTO = /^#(SKONTO|VERZUG)#TAGE=\d+#PROZENT=\d+\.\d{2}(#BASISBETRAG=-?\d+\.\d{2})?#$/;

const BETRAEGE: [term: string, regel: string, name: string][] = [
  ["BT-106", "BR-DEC-09", "Summe der Positionen"],
  ["BT-109", "BR-DEC-12", "Netto"],
  ["BT-110", "BR-DEC-13", "Umsatzsteuer"],
  ["BT-112", "BR-DEC-14", "Gesamt"],
  ["BT-115", "BR-DEC-18", "Zu zahlen"],
  ["BT-116", "BR-DEC-19", "Netto je Satz"],
  ["BT-117", "BR-DEC-20", "Steuer je Satz"],
  ["BT-131", "BR-DEC-23", "Betrag der Position"],
];

/** Jeder falsche Wert einmal, auch wenn ihn zwanzig Positionen tragen */
const einmal = (befunde: Befund[]) => [...new Map(befunde.map((b) => [`${b.regel} ${b.feld} ${b.wert}`, b])).values()];

function daten({ root }: Rechnungsfall): Befund[] {
  const namen: [string, string][] = [
    ["BT-2", "Rechnungsdatum"],
    ["BT-9", "Fälligkeit"],
    ["BT-72", "Zeitpunkt der Leistung"],
    ["BT-73", "Beginn der Leistung"],
    ["BT-74", "Ende der Leistung"],
  ];
  const [von, bis] = [datum(wert(root, "BT-73")), datum(wert(root, "BT-74"))];
  return [
    ...namen.flatMap(([term, name]) =>
      suche(root, term)
        .filter((k) => k.value && !datum(k.value))
        .map((k) =>
          befund({
            regel: "Datum",
            feld: `${name} (${term})`,
            wert: k.value!,
            text: "Dieses Datum gibt es nicht.",
            vorsteuer: term === "BT-2",
            tun: "Bitte den Lieferanten um eine korrigierte Rechnung.",
          }),
        ),
    ),
    ...(von && bis && bis < von
      ? [
          befund({
            regel: "BR-29",
            feld: "Ende der Leistung (BT-74)",
            wert: bis.split("-").reverse().join("."),
            text: "Das Ende der Leistung liegt vor dem Beginn.",
            vorsteuer: true,
            tun: "Bitte den Lieferanten um eine korrigierte Rechnung.",
          }),
        ]
      : []),
  ];
}

function laenderUndSteuer({ root }: Rechnungsfall): Befund[] {
  const laender = ["BT-40", "BT-55", "BT-69", "BT-80"].flatMap((term) =>
    suche(root, term)
      .filter((k) => k.value && !COUNTRY_CODES.has(k.value))
      .map((k) => befund({ regel: "BR-CL-14", feld: `Land (${term})`, wert: k.value!, text: "Diesen Ländercode gibt es nicht." })),
  );
  // Griechenland schreibt EL statt GR (Art. 215 MwStSystRL)
  const ustId = ["BT-31", "BT-48", "BT-63"].flatMap((term) =>
    suche(root, term)
      .filter((k) => k.value && !(COUNTRY_CODES.has(k.value.slice(0, 2)) || k.value.startsWith("EL")))
      .map((k) =>
        befund({
          regel: "BR-CO-09",
          feld: `${term === "BT-48" ? "Deine USt-IdNr." : "USt-IdNr. des Lieferanten"} (${term})`,
          wert: k.value!,
          text: "Eine USt-IdNr. beginnt mit dem Land, etwa DE.",
          tun: "Prüfe die Nummer. Steht dort eine Steuernummer, gehört sie in ein anderes Feld.",
        }),
      ),
  );
  return [...laender, ...ustId];
}

function zahlung({ root, xrechnung }: Rechnungsfall): Befund[] {
  const wege = suche(root, "BG-16").filter((w) => ["30", "58", "59"].includes(wert(w, "BT-81") ?? ""));
  const iban = wege.flatMap((w) =>
    suche(w, "BT-84")
      .filter((k) => k.value && /^[A-Z]{2}\d{2}/.test(k.value.replace(/\s/g, "")) && ibanProblem(k.value) !== null)
      .map((k) =>
        befund({
          regel: "BR-DE-19",
          stufe: "warnung",
          feld: "IBAN (BT-84)",
          wert: k.value!,
          text: "Die Prüfsumme der IBAN stimmt nicht.",
          tun: "Überweise nicht auf diese IBAN. Frag den Lieferanten auf einem Weg, den du schon kennst.",
        }),
      ),
  );
  if (!xrechnung) return iban;
  const skonto = (wert(root, "BT-20") ?? "")
    .split("\n")
    .map((z) => z.trim())
    .filter((z) => z.startsWith("#") && !SKONTO.test(z))
    .map((z) =>
      befund({
        regel: "BR-DE-18",
        feld: "Zahlungsbedingungen (BT-20)",
        wert: z,
        text: "Das Skonto ist nicht so geschrieben, dass Programme es lesen können.",
        tun: "Trag Skonto und Frist am Beleg selbst ein.",
      }),
    );
  return [...iban, ...skonto];
}

export function codeBefunde(fall: Rechnungsfall): Befund[] {
  const { root, waehrung, xrechnung, zeilen } = fall;
  const art = wert(root, "BT-3");
  const arten = xrechnung ? RECHNUNGSARTEN_XR : RECHNUNGSARTEN;
  return einmal([
    ...(art && !arten.has(art)
      ? [
          befund({
            regel: xrechnung ? "BR-DE-17" : "BR-CL-01",
            feld: "Art der Rechnung (BT-3)",
            wert: art,
            text: "Dieser Code für die Art der Rechnung ist nicht erlaubt.",
            stufe: xrechnung ? "warnung" : "fehler",
          }),
        ]
      : []),
    ...(CURRENCY_CODES.has(waehrung)
      ? []
      : [befund({ regel: "BR-CL-04", feld: "Währung (BT-5)", wert: waehrung, text: "Diesen Währungscode gibt es nicht." })]),
    ...laenderUndSteuer(fall),
    ...[...suche(root, "BT-118"), ...suche(root, "BT-151")]
      .filter((k) => k.value && !KATEGORIEN.has(k.value))
      .map((k) =>
        befund({ regel: "BR-CL-17", feld: `Art der Besteuerung (${k.term})`, wert: k.value!, text: "Diesen Code für die Besteuerung gibt es nicht." }),
      ),
    ...zeilen
      .map((z) => wert(z, "BT-130"))
      .filter((code): code is string => code !== undefined && !UNIT_CODES.has(code))
      .map((code) =>
        befund({ regel: "BR-CL-23", stufe: "warnung", feld: "Einheit (BT-130)", wert: code, text: "Diesen Code für eine Einheit gibt es nicht." }),
      ),
    ...BETRAEGE.flatMap(([term, regel, name]) =>
      suche(root, term)
        .filter((k) => nachkommastellen(k.value) > 2)
        .map((k) => befund({ regel, feld: `${name} (${term})`, wert: k.value!, text: "Der Betrag hat mehr als zwei Nachkommastellen." })),
    ),
    ...daten(fall),
    ...zahlung(fall),
  ]);
}
