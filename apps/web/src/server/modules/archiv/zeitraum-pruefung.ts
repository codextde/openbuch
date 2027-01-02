import {
  isPersonengesellschaft,
  bwaZeitraumText,
  kalenderjahr,
  kontenklasse,
  wirtschaftsjahr,
  wirtschaftsjahrZu,
  type Kontenrahmen,
  type Zeitraum,
} from "@haben/core";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import type { Sicht } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { datevVorgaenge } from "../auswertungen/index.ts";
import { cashBookFiles } from "../bank/index.ts";
import { accountName, ledgerRangeVonBis, saldenlisteMitVortrag } from "../buchhaltung/index.ts";
import { refreshOwnAccountNames } from "../eigene-konten/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { mitIndexXml } from "./beschreibung.ts";
import { csv, money } from "./csv.ts";
import { auditCsv } from "./export-audit.ts";
import { benutzerCsv } from "./export-benutzer.ts";
import { assetsFile, journalFile } from "./export-bookings.ts";
import { documentFiles } from "./export-documents.ts";
import { invoiceFiles, invoicesOfYear } from "./export-invoices.ts";
import { ausgelassen, HABEN_VERSION } from "./export-readme.ts";
import { type ArchiveFile, zipArchive } from "./export-zip.ts";
import { dateienDerBuchungen } from "./openbuch/weitere-dateien.ts";

/*
 * Export für die Betriebsprüfung (SB-126, SB-127): Datenträgerüberlassung nach § 147 Abs. 6 Satz 1 Nr. 3 AO für ein Jahr, ein Quartal, einen Monat oder freie
 * Tage. Dieselben Dateien wie im Jahresarchiv, beschränkt auf den Zeitraum der Prüfung; die index.xml beschreibt sie für die Prüfsoftware.
 */

export interface PruefungOptionen {
  /** Originaldateien der Belege und PDF und XML der Rechnungen */
  dateien: boolean;
  anlagen: boolean;
  protokoll: boolean;
}

const encoder = new TextEncoder();

const tabelle = (path: string, kopf: string[], zeilen: Parameters<typeof csv>[1]): ArchiveFile => ({ path, content: csv(kopf, zeilen), compress: true });

/** Bebuchte Konten mit Namen und Klasse, dazu ihre Salden, solange der Zeitraum in einem Wirtschaftsjahr liegt */
async function kontenplan(z: Zeitraum): Promise<ArchiveFile> {
  const { journalEntries: e, journalLines: l } = schema;
  const konten = await db
    .selectDistinct({ kontenrahmen: e.kontenrahmen, account: l.account })
    .from(l)
    .innerJoin(e, eq(l.entryId, e.id))
    .where(and(gte(e.date, z.von), lte(e.date, z.bis)))
    .orderBy(asc(e.kontenrahmen), asc(l.account));
  return tabelle(
    "stammdaten/kontenplan.csv",
    ["Kontenrahmen", "Konto", "Bezeichnung", "Kontenklasse"],
    konten.map(({ kontenrahmen, account }) => [
      kontenrahmen,
      account,
      accountName(kontenrahmen as Kontenrahmen, account),
      kontenklasse(kontenrahmen as Kontenrahmen, account),
    ]),
  );
}

async function salden(z: Zeitraum): Promise<ArchiveFile> {
  const range = ledgerRangeVonBis(wirtschaftsjahrEinstellung(await loadCompany()), z);
  return tabelle(
    "buchungen/salden.csv",
    ["Kontenrahmen", "Konto", "Bezeichnung", "Eröffnung", "Soll", "Haben", "Saldo"],
    (await saldenlisteMitVortrag(range)).map((s) => [s.kontenrahmen, s.account, s.name, money(s.eroeffnung), money(s.soll), money(s.haben), money(s.saldo)]),
  );
}

/** Kunden und Lieferanten, zu denen es im Zeitraum eine Buchung gibt */
async function geschaeftspartner(z: Zeitraum): Promise<ArchiveFile[]> {
  const { journalEntries: e, contacts: k } = schema;
  const buchungen = await db
    .select({ sourceType: e.sourceType, sourceId: e.sourceId })
    .from(e)
    .where(and(gte(e.date, z.von), lte(e.date, z.bis)));
  const vorgaenge = [...(await datevVorgaenge(buchungen)).values()];
  const ids = (rolle: "debitor" | "kreditor") => [...new Set(vorgaenge.flatMap((v) => (v.bezug?.rolle === rolle && v.contactId ? [v.contactId] : [])))];
  const datei = async (path: string, rolle: "debitor" | "kreditor") => {
    const gesucht = ids(rolle);
    const zeilen = gesucht.length ? await db.select().from(k).where(inArray(k.id, gesucht)).orderBy(asc(k.name), asc(k.id)) : [];
    return tabelle(
      path,
      ["Nummer", "Personenkonto", "Name", "Adresszusatz", "Straße", "PLZ", "Ort", "Land", "USt-IdNr.", "ID"],
      zeilen.map((c) => [
        rolle === "debitor" ? c.kundennummer : c.lieferantennummer,
        rolle === "debitor" ? c.debitorNr : c.kreditorNr,
        c.name,
        c.adresszusatz,
        c.strasse,
        c.plz,
        c.ort,
        c.land,
        c.ustId,
        c.id,
      ]),
    );
  };
  return [await datei("stammdaten/debitoren.csv", "debitor"), await datei("stammdaten/kreditoren.csv", "kreditor")];
}

const menge = (tausendstel: number) =>
  `${tausendstel < 0 ? "-" : ""}${Math.floor(Math.abs(tausendstel) / 1000)},${String(Math.abs(tausendstel) % 1000).padStart(3, "0")}`;

/** Positionen der Rechnungen in rechnungen.csv, in ihrer Reihenfolge; Beträge in der Währung der Rechnung */
async function positionen(z: Zeitraum): Promise<ArchiveFile> {
  const rechnungen = await invoicesOfYear(z);
  const p = schema.invoiceLines;
  const zeilen = rechnungen.length
    ? await db
        .select()
        .from(p)
        .where(
          inArray(
            p.invoiceId,
            rechnungen.map((r) => r.id),
          ),
        )
        .orderBy(asc(p.position))
    : [];
  return tabelle(
    "rechnungen/positionen.csv",
    [
      "Rechnung",
      "Position",
      "Artikelnummer",
      "Bezeichnung",
      "Beschreibung",
      "Menge",
      "Einheit",
      "Einzelpreis",
      "Steuersatz",
      "Netto",
      "Währung",
      "Rechnung-ID",
    ],
    rechnungen.flatMap((r) =>
      zeilen
        .filter((l) => l.invoiceId === r.id)
        .map((l) => [
          r.number,
          l.position,
          l.itemNumber,
          l.description,
          l.detail,
          menge(l.quantity),
          l.unit,
          money(l.unitPrice),
          money(l.taxRate),
          money(l.net),
          r.currency,
          r.id,
        ]),
    ),
  );
}

const gleich = (a: Zeitraum, b: Zeitraum) => a.von === b.von && a.bis === b.bis;

interface Umfang {
  anlagen: boolean;
  kasse: boolean;
  salden: boolean;
  sicht: Sicht;
}

function liesmich(z: Zeitraum, firma: string, { dateien, protokoll }: PruefungOptionen, extra: Umfang): string {
  const zeilen = [
    `Haben – Daten für die Betriebsprüfung`,
    ``,
    `Firma:     ${firma}`,
    `Zeitraum:  ${bwaZeitraumText(z)} (${z.von} bis ${z.bis})`,
    `Erstellt:  ${today()} mit Haben ${HABEN_VERSION}`,
    ``,
    ...(ausgelassen(extra.sicht) ? [ausgelassen(extra.sicht), ``] : []),
    `buchungen/journal.csv          alle Buchungen, je Buchungszeile eine Zeile`,
    ...(extra.salden ? [`buchungen/salden.csv           Eröffnung, Verkehrszahlen und Saldo je Konto`] : []),
    `stammdaten/kontenplan.csv      bebuchte Konten mit Bezeichnung`,
    `stammdaten/debitoren.csv       Kunden mit Buchungen im Zeitraum`,
    `stammdaten/kreditoren.csv      Lieferanten mit Buchungen im Zeitraum`,
    `rechnungen/rechnungen.csv      festgeschriebene Ausgangsrechnungen, dazu positionen.csv`,
    `belege/belege.csv              Eingangsbelege, dazu positionen.csv`,
    ...(dateien ? [`rechnungen/, belege/           PDF, XML und Originaldateien; die Spalten „Datei“ nennen sie`] : []),
    ...(dateien ? [`buchungen/                     nur wenn vorhanden: Dateien an Buchungen von Hand`] : []),
    ...(extra.anlagen ? [`anlagen/anlagenverzeichnis.csv Anlagenverzeichnis des Jahres`] : []),
    ...(extra.kasse ? [`kasse/kassenbuch.csv           Kassenbuch`] : []),
    ...(protokoll
      ? [
          `protokoll/audit.csv            Änderungsprotokoll des Zeitraums`,
          `protokoll/benutzer.csv         Personen, Zugänge und Dienste zur Spalte „Benutzer“ in audit.csv`,
        ]
      : []),
    `index.xml                      Beschreibung der CSV-Dateien nach dem Beschreibungsstandard der`,
    `                               Finanzverwaltung (GDPdU), dazu die DTD gdpdu-01-03-2019.dtd`,
    ``,
    `CSV-Dateien: UTF-8, Semikolon, Dezimalkomma, Datum als JJJJ-MM-TT.`,
    `Die Quell-ID einer Buchung ist die ID der Rechnung, des Belegs oder der Zahlung.`,
    `Rechnungen zählen nach Rechnungsdatum, Belege nach Belegdatum, Buchungen nach Buchungsdatum.`,
    ``,
  ];
  return zeilen.join("\r\n");
}

async function* dateienDerPruefung(z: Zeitraum, optionen: PruefungOptionen, sicht: Sicht): AsyncGenerator<ArchiveFile> {
  const company = await loadCompany();
  const einstellung = wirtschaftsjahrEinstellung(company);
  await refreshOwnAccountNames();
  const wj = wirtschaftsjahrZu(z.bis, einstellung);
  const einWirtschaftsjahr = wirtschaftsjahrZu(z.von, einstellung).jahr === wj.jahr;
  // Das Anlagenverzeichnis gilt für ein ganzes Wirtschaftsjahr
  const jahr = wirtschaftsjahr(wj.jahr, einstellung);
  const anlagen = optionen.anlagen && jahr !== null && gleich(z, { von: jahr.von, bis: jahr.bis });
  const kasse = (await db.select({ id: schema.cashEntries.id }).from(schema.cashEntries).limit(1)).length > 0;
  const probleme: string[] = [];

  yield {
    path: "LIESMICH.txt",
    content: encoder.encode(liesmich(z, company.name, optionen, { anlagen, kasse, salden: einWirtschaftsjahr, sicht })),
    compress: true,
  };
  yield await journalFile(z, isPersonengesellschaft(company.rechtsform), sicht);
  if (einWirtschaftsjahr) yield await salden(z);
  yield await kontenplan(z);
  yield* await geschaeftspartner(z);
  const nummern = yield* invoiceFiles(z, probleme, optionen.dateien);
  yield await positionen(z);
  yield* documentFiles(z, company, probleme, nummern, optionen.dateien);
  if (optionen.dateien) yield* dateienDerBuchungen(z, probleme);
  if (anlagen) yield await assetsFile(wj.jahr);
  if (kasse) yield { path: "kasse/kassenbuch.csv", content: encoder.encode((await cashBookFiles(z, today())).csv), compress: true };
  if (optionen.protokoll) {
    const kennungen = new Set<string>();
    yield { path: "protokoll/audit.csv", content: auditCsv(z, sicht, kennungen), compress: true };
    yield { path: "protokoll/benutzer.csv", content: await benutzerCsv(z, kennungen), compress: true };
  }
  if (probleme.length > 0) yield { path: "FEHLER.txt", content: encoder.encode(`Diese Dateien fehlen:\n\n${probleme.join("\n")}\n`), compress: true };
}

export async function pruefungZip(z: Zeitraum, optionen: PruefungOptionen, now: Date, sicht: Sicht): Promise<AsyncGenerator<Uint8Array>> {
  const { name, ort } = await loadCompany();
  const info = { name: name || "–", ort: ort || "–", jahr: kalenderjahr(z.bis), version: HABEN_VERSION, titel: `Betriebsprüfung ${bwaZeitraumText(z)}` };
  return zipArchive(mitIndexXml(dateienDerPruefung(z, optionen, sicht), info), now);
}
