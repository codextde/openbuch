import { addDays, type Bericht, type Kontenrahmen, kontenklasse, type SaldenZeile, saldoSeite, zeitraumImDateinamen } from "@haben/core";
import { buildBerichtPdf, companyFilename } from "@haben/dokumente";
import { formatDate } from "../../../lib/format.ts";
import { JOURNAL_SOURCE, type JournalSource } from "../../../lib/journal-herkunft.ts";
import { loadCompany } from "../stammdaten/index.ts";
import { mitGeldkontoNamen } from "./geldkonto-namen.ts";
import { geldkontoBezeichnung, kontenZurAuswahl } from "./journal.ts";
import { kontenblatt, type LedgerRange, saldenliste } from "./ledger.ts";

/* Saldenliste und Kontenblatt als PDF; die CSV kommt aus @haben/core (saldenlisteToCsv, kontenblattToCsv) */

const LEER = { eroeffnung: 0, vortrag: 0, soll: 0, haben: 0, sollJahr: 0, habenJahr: 0, saldo: 0 };

/** Die Saldenliste und dazu jedes Konto des Kontenrahmens, auf dem im Zeitraum nichts steht */
export async function mitLeerenKonten(rows: SaldenZeile[], kontenrahmen: Kontenrahmen): Promise<SaldenZeile[]> {
  const da = new Set(rows.filter((r) => r.kontenrahmen === kontenrahmen).map((r) => r.account));
  const leere = Object.entries(await kontenZurAuswahl(kontenrahmen))
    .filter(([account]) => /^\d{4}$/.test(account) && !da.has(account))
    .map(([account, name]) => ({ kontenrahmen, account, name, ...LEER }));
  return [...rows, ...leere].sort((a, b) => a.account.localeCompare(b.account));
}

/** Zeitraum und Stand über der Tabelle */
export const zeitraumKopf = ({ from, to }: LedgerRange, heute: string): [string, string][] => [
  ["Zeitraum", `${formatDate(from)} bis ${formatDate(addDays(to, -1))}`],
  ["Stand", formatDate(heute)],
];

export const zeitraumDateiname = (stamm: string, { from, to }: LedgerRange, firma: string, format: "csv" | "pdf") =>
  companyFilename(`${stamm}-${zeitraumImDateinamen({ von: from, bis: addDays(to, -1) })}`, firma, format);

const betrag = (cents: number) => (cents === 0 ? "" : cents);
export const saldoZellen = (saldo: number) => [Math.abs(saldo), saldoSeite(saldo)] as const;
const rechts = (titel: string, breite: `${number}em` = "7em") => ({ titel, rechts: true, breite });

export async function saldenlistePdf(range: LedgerRange, leere: boolean, heute: string) {
  const { name: firma, kontenrahmen } = await loadCompany();
  const gebucht = await mitGeldkontoNamen(await saldenliste(range));
  const rows = leere ? await mitLeerenKonten(gebucht, kontenrahmen) : gebucht;
  const klassen = [...new Set(rows.map((r) => `${r.account.charAt(0)} · ${kontenklasse(r.kontenrahmen, r.account)}`))];
  const summen = (liste: readonly SaldenZeile[]) => (["soll", "haben", "sollJahr", "habenJahr"] as const).map((feld) => liste.reduce((s, r) => s + r[feld], 0));
  const bericht: Bericht = {
    titel: "Summen- und Saldenliste",
    firma,
    quer: true,
    kopf: zeitraumKopf(range, heute),
    tabellen: [
      {
        spalten: [
          { titel: "Konto", breite: "4em" },
          { titel: "Bezeichnung" },
          rechts("Eröffnung"),
          { titel: "", breite: "1.5em" },
          rechts("Soll"),
          rechts("Haben"),
          rechts("Soll kumuliert"),
          rechts("Haben kumuliert"),
          rechts("Saldo"),
          { titel: "", breite: "1.5em" },
        ],
        zeilen: [
          ...klassen.flatMap((klasse) => {
            const eigene = rows.filter((r) => `${r.account.charAt(0)} · ${kontenklasse(r.kontenrahmen, r.account)}` === klasse);
            return [
              { zellen: ["", `Klasse ${klasse}`, "", "", ...summen(eigene), "", ""], art: "gruppe" as const },
              ...eigene.map((r) => ({
                zellen: [
                  r.account,
                  r.name,
                  ...(r.eroeffnung === 0 ? ["", ""] : saldoZellen(r.eroeffnung)),
                  ...[r.soll, r.haben, r.sollJahr, r.habenJahr].map(betrag),
                  ...saldoZellen(r.saldo),
                ],
              })),
            ];
          }),
          { zellen: ["", "Summe", "", "", ...summen(rows), "", ""], art: "summe" as const },
        ],
        leer: "Keine Buchungen in diesem Zeitraum.",
      },
    ],
    hinweise: ["S = Soll, H = Haben. Kumuliert zählt ab Jahresbeginn bis zum Ende des Zeitraums, ohne Eröffnung."],
  };
  return { filename: zeitraumDateiname("Saldenliste", range, firma, "pdf"), pdf: buildBerichtPdf(bericht, heute) };
}

export async function kontenblattPdf(konto: string, range: LedgerRange, heute: string) {
  const { name: firma, kontenrahmen } = await loadCompany();
  const blatt = await kontenblatt(konto, range);
  const name = (await geldkontoBezeichnung(blatt.kontenrahmen ?? kontenrahmen, konto)) ?? blatt.name;
  const bericht: Bericht = {
    titel: `Kontenblatt ${konto}`,
    firma,
    quer: true,
    kopf: [["Konto", `${konto} ${name}`.trim()], ...zeitraumKopf(range, heute)],
    tabellen: [
      {
        spalten: [
          { titel: "Datum", breite: "6em" },
          { titel: "Buchungstext" },
          { titel: "Gegenkonto", breite: "9em" },
          { titel: "Herkunft", breite: "8em" },
          rechts("Soll"),
          rechts("Haben"),
          rechts("Saldo"),
          { titel: "", breite: "1.5em" },
        ],
        zeilen: [
          { zellen: [formatDate(range.from), "Eröffnung", "", "", "", "", ...saldoZellen(blatt.eroeffnung)], art: "gruppe" as const },
          ...blatt.zeilen.map((z) => ({
            zellen: [
              formatDate(z.date),
              z.description,
              z.gegenkonten.join(", "),
              z.reversal ? "Gegenbuchung" : (JOURNAL_SOURCE[z.sourceType as JournalSource] ?? z.sourceType),
              betrag(z.soll),
              betrag(z.haben),
              ...saldoZellen(z.saldo),
            ],
          })),
          { zellen: ["", "Summe und Saldo am Ende", "", "", blatt.soll, blatt.haben, ...saldoZellen(blatt.saldo)], art: "summe" as const },
        ],
      },
    ],
    hinweise: ["S = Soll, H = Haben."],
  };
  return { filename: zeitraumDateiname(`Kontenblatt-${konto}`, range, firma, "pdf"), pdf: buildBerichtPdf(bericht, heute) };
}
