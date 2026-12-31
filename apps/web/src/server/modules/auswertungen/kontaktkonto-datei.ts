import { toCsv, zeitraumImDateinamen, type Zeitraum } from "@haben/core";
import { buildKontoauszugPdf, buildSaldenbestaetigungPdf, kontoDateiname } from "@haben/dokumente";
import type { KontoFormat, KontoSeite } from "../../../lib/konto-auswahl.ts";
import { db } from "../../db/index.ts";
import { buyerFrom, draftSeller } from "../rechnungen/index.ts";
import { loadCompany, loadLetterhead, mitBriefpapier, mitEingebautemLayout } from "../stammdaten/index.ts";
import { kontaktkonto, type Kontaktkonto } from "./kontaktkonto.ts";

/* Dateien zum Konto eines Kontakts (docs/kontakte.md): Auszug als PDF und CSV, Saldenbestätigung zum letzten Tag des Zeitraums */

const KOPF = ["Datum", "Vorgang", "Beleg", "Soll", "Haben", "Saldo"];

const alsCsv = ({ konto, zeitraum }: Kontaktkonto) =>
  toCsv([
    KOPF,
    [zeitraum.von, "Anfangssaldo", "", "", "", konto.anfang],
    ...konto.zeilen.map((z) => [z.datum, z.text, z.beleg, z.betrag > 0 ? z.betrag : "", z.betrag < 0 ? -z.betrag : "", z.saldo]),
    [zeitraum.bis, "Endsaldo", "", konto.soll, konto.haben, konto.ende],
  ]);

/** Der Briefkopf mit den heutigen Angaben von Firma und Kontakt, wie auf der Übersicht offener Rechnungen */
async function blattVon({ kontakt, seite }: Kontaktkonto, heute: string) {
  const letterhead = await mitEingebautemLayout("rechnung", await loadLetterhead(db, kontakt.letterheadProfileId));
  const { bankverbindungId, letterheadProfileId } = kontakt;
  const seller = await draftSeller(db, await loadCompany(), { bankverbindungId, letterheadProfileId });
  return { ...letterhead, date: heute, language: kontakt.language, seite, seller, buyer: buyerFrom(kontakt) };
}

/** null ohne den Kontakt; hinter der Laufkundschaft stehen viele Kunden, denen niemand einen gemeinsamen Saldo bestätigt */
export async function kontoDatei(id: string, seite: KontoSeite, zeitraum: Zeitraum, format: KontoFormat, heute: string) {
  // Eine Bestätigung gilt für einen Tag, der schon war; „bis Jahresende“ meint im laufenden Jahr heute
  const stichtag = zeitraum.bis > heute ? heute : zeitraum.bis;
  const auszug = await kontaktkonto(id, seite, format === "saldenbestaetigung" ? { von: stichtag, bis: stichtag } : zeitraum, heute);
  if (!auszug || (format === "saldenbestaetigung" && auszug.kontakt.systemkontakt)) return null;
  const { konto, offen } = auszug;
  const blatt = await blattVon(auszug, heute);
  if (format === "saldenbestaetigung") {
    const pdf = await buildSaldenbestaetigungPdf({ ...blatt, stichtag, saldo: konto.ende, offen });
    return { art: "pdf" as const, pdf: await mitBriefpapier(pdf, blatt), filename: kontoDateiname("saldenbestaetigung", blatt, stichtag, "pdf") };
  }
  const filename = kontoDateiname("auszug", blatt, zeitraumImDateinamen(zeitraum), format);
  if (format === "csv") return { art: "csv" as const, csv: alsCsv(auszug), filename };
  const zeilen = konto.zeilen.map((z) => ({ ...z, text: blatt.language === "en" ? z.textEn : z.text }));
  return { art: "pdf" as const, pdf: await mitBriefpapier(buildKontoauszugPdf({ ...blatt, ...zeitraum, ...konto, zeilen }), blatt), filename };
}
