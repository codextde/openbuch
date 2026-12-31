import { type Bericht, toCsv, zeitraumImDateinamen } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { JOURNAL_STEUER, type JournalSuche, journalTreffer, journalWahl } from "../../../lib/journal-auswahl.ts";
import { JOURNAL_SOURCE } from "../../../lib/journal-herkunft.ts";
import { UserError } from "../../errors.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { loadJournalZeitraum } from "./journal.ts";

/** Mehr Zeilen setzt das PDF nicht in vertretbarer Zeit; die CSV hat keine Grenze */
const PDF_ZEILEN = 20_000;

class JournalDateiError extends UserError {}

const auswahlText = ({ nach, herkunft, steuer, konto, betrag, suche }: JournalSuche): string[] => [
  ...(nach ? ["nach Leistungsdatum"] : []),
  ...(herkunft ? [`Herkunft ${JOURNAL_SOURCE[herkunft]}`] : []),
  ...(steuer ? [`Steuer ${JOURNAL_STEUER[steuer].label}`] : []),
  ...(konto ? [`Konten ${konto}…`] : []),
  ...(betrag ? [`Betrag ${betrag}`] : []),
  ...(suche ? [`Suche „${suche}“`] : []),
];

/** Das Journal mit genau den Buchungen der Seite, älteste zuerst: CSV mit einer Zeile je Buchungszeile oder PDF */
export async function journalDatei(format: "csv" | "pdf", suche: JournalSuche, heute: string) {
  const { name: firma, wirtschaftsjahrBeginn } = await loadCompany();
  const { zeitraum } = journalWahl(suche, wirtschaftsjahrBeginn);
  const buchungen = journalTreffer(await loadJournalZeitraum(zeitraum, suche.nach), suche).toReversed();
  const filename = companyFilename(`Journal-${zeitraumImDateinamen(zeitraum)}`, firma, format);
  const quelle = (b: (typeof buchungen)[number]) => (b.reversal ? "Gegenbuchung" : JOURNAL_SOURCE[b.sourceType]);
  if (format === "csv") {
    const kopf = ["Datum", "Leistungsdatum", "Herkunft", "Buchungstext", "Konto", "Bezeichnung", "Soll (EUR)", "Haben (EUR)", "Steuerschlüssel"];
    return {
      format,
      filename,
      csv: toCsv([
        [...kopf, "KOST1", "KOST2", "Buchungs-ID"],
        ...buchungen.flatMap((b) =>
          b.lines.map((l) => [
            b.date,
            b.leistung ?? "",
            quelle(b),
            b.description,
            l.account,
            l.name,
            l.debit || "",
            l.credit || "",
            l.taxCode ?? "",
            l.kost1 ?? "",
            l.kost2 ?? "",
            b.id,
          ]),
        ),
      ]),
    };
  }
  const anzahl = buchungen.reduce((s, b) => s + b.lines.length, 0);
  if (anzahl > PDF_ZEILEN) {
    throw new JournalDateiError(`Das PDF fasst höchstens ${PDF_ZEILEN.toLocaleString("de-DE")} Buchungszeilen. Verkleinere den Zeitraum oder nimm die CSV.`);
  }
  const summe = (feld: "debit" | "credit") => buchungen.reduce((s, b) => s + b.lines.reduce((t, l) => t + l[feld], 0), 0);
  const auswahl = auswahlText(suche);
  const zahl = (titel: string) => ({ titel, rechts: true, breite: "7em" as const });
  const bericht: Bericht = {
    titel: "Journal",
    firma,
    quer: true,
    kopf: [
      ["Zeitraum", `${formatDate(zeitraum.von)} bis ${formatDate(zeitraum.bis)}`],
      ...(auswahl.length > 0 ? [["Auswahl", auswahl.join(", ")] as [string, string]] : []),
      ["Buchungen", buchungen.length.toLocaleString("de-DE")],
      ["Stand", formatDate(heute)],
    ],
    tabellen: [
      {
        spalten: [
          { titel: "Datum", breite: "6em" },
          { titel: "Herkunft", breite: "8em" },
          { titel: "Buchungstext" },
          { titel: "Konto", breite: "4em" },
          { titel: "Bezeichnung" },
          zahl("Soll"),
          zahl("Haben"),
          { titel: "Steuer", breite: "6em" },
        ],
        zeilen: [
          ...buchungen.flatMap((b) =>
            b.lines.map((l, i) => ({
              zellen: [
                ...(i === 0 ? [formatDate(b.date), quelle(b), b.description] : ["", "", ""]),
                l.account,
                l.name,
                l.debit || "",
                l.credit || "",
                l.taxCode ?? "",
              ],
            })),
          ),
          { zellen: ["", "", "Summe", "", "", summe("debit"), summe("credit"), ""], art: "summe" as const },
        ],
        leer: "Keine Buchung passt zur Auswahl.",
      },
    ],
    hinweise: [],
  };
  return { format, filename, pdf: await buildBerichtPdf(bericht, heute) };
}
