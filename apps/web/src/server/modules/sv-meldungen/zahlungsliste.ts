import { type Bericht, berichtCsv, type BerichtSpalte, type BerichtZeile, formatEuro, monatsname } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { type LohnZahlung, lohnZahlungen } from "../bank/index.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { type Abgabe, dateiText, lohnAbgaben } from "./abgaben.ts";

/* Zahlungsliste eines Monats (docs/lohn-buchung.md): was an Beschäftigte, Kassen, Finanzamt und Dritte geht, mit Bankverbindung */

const SPALTEN = (wer: string, wann: string): BerichtSpalte[] => [
  { titel: wer },
  { titel: "IBAN", breite: "14em" },
  { titel: wann, breite: "7em" },
  { titel: "Zahlung", breite: "13em" },
  { titel: "Betrag in Euro", rechts: true, breite: "8em" },
];

const iban = (text: string) => text.replace(/(.{4})/g, "$1 ").trim() || "fehlt";

function lohnStand(z: LohnZahlung): string {
  if (z.bar) return `Bar am ${formatDate(z.bar.datum)}, Kassenbuch Nr. ${z.bar.nummer}`;
  if (z.stand.offen > 0) return "Offen";
  return dateiText(z.ueberweisungen[0]) ?? (z.stand.gezahlt.vermerk > 0 ? "Als überwiesen vermerkt" : "Bezahlt laut Bankabgleich");
}

const lohnZeile = (z: LohnZahlung): BerichtZeile => ({
  zellen: [z.name, z.bar ? "" : iban(z.iban), formatDate(z.zahltag), lohnStand(z), z.amount],
});

function zahlungText(a: Abgabe): string {
  if (a.guthaben) return a.betrag < 0 ? "Guthaben" : `${formatEuro(-a.offen)} zu viel überwiesen`;
  return a.lastschrift ? "Lastschrift" : (dateiText(a.ueberweisungen[0]) ?? "Offen");
}

const abgabeZeile = (a: Abgabe): BerichtZeile => ({
  zellen: [`${a.empfaenger}, ${a.wofuer}`, a.lastschrift ? "" : iban(a.iban), formatDate(a.faellig), zahlungText(a), a.betrag],
});

const mitSumme = (zeilen: BerichtZeile[]): BerichtZeile[] =>
  zeilen.length === 0 ? [] : [...zeilen, { art: "summe", zellen: ["Summe", "", "", "", zeilen.reduce((s, z) => s + Number(z.zellen[4]), 0)] }];

export async function zahlungsliste(year: number, month: number, heute: string): Promise<Bericht> {
  const [{ abrechnungen }, abgaben, company] = await Promise.all([lohnZahlungen(year, month), lohnAbgaben(year, month, heute), loadCompany()]);
  const dritte = abgaben.filter((a) => a.art === "dritte").map(abgabeZeile);
  return {
    titel: `Zahlungsliste ${monatsname(year, month)}`,
    firma: company.name,
    kopf: [["Stand", formatDate(heute)]],
    tabellen: [
      { titel: "Löhne und Gehälter", spalten: SPALTEN("Name", "Zahltag"), zeilen: mitSumme(abrechnungen.map(lohnZeile)), leer: "Noch nichts festgeschrieben." },
      {
        titel: "Beiträge und Lohnsteuer",
        spalten: SPALTEN("Empfänger", "Fällig"),
        zeilen: mitSumme(abgaben.filter((a) => a.art !== "dritte").map(abgabeZeile)),
        leer: "Nichts zu zahlen.",
      },
      ...(dritte.length > 0
        ? [{ titel: "Betriebsrente, vermögenswirksame Leistungen, Pfändungen", spalten: SPALTEN("Empfänger", "Zahltag"), zeilen: mitSumme(dritte) }]
        : []),
    ],
    hinweise: [
      "Überweisung zum … heißt: Der Betrag steht in einer erzeugten SEPA-Datei. Ob die Bank sie ausgeführt hat, zeigt der Bankabgleich.",
      ...(abgaben.some((a) => a.hinweise.some((h) => h.includes("kann sich"))) ? ["Mindestens ein Betrag kann sich bis zur Fälligkeit noch ändern."] : []),
    ],
    quer: true,
  };
}

export async function zahlungslisteDatei(year: number, month: number, format: "pdf" | "csv", heute: string) {
  const bericht = await zahlungsliste(year, month, heute);
  const filename = companyFilename(`Zahlungsliste-${year}-${String(month).padStart(2, "0")}`, bericht.firma, format);
  return format === "csv" ? { format, filename, csv: berichtCsv(bericht) } : { format, filename, pdf: await buildBerichtPdf(bericht, heute) };
}
