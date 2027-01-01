import { toCsv, zeitraumImDateinamen, type Zeitraum } from "@haben/core";
import { buildKontoauszugPdf, buildSaldenbestaetigungPdf, kontoDateiname } from "@haben/dokumente";
import type { KontoFormat, KontoSeite } from "../../../lib/konto-auswahl.ts";
import { db } from "../../db/index.ts";
import { buyerFrom, draftSeller } from "../rechnungen/index.ts";
import { loadCompany, loadLetterhead, mitBriefpapier, mitEingebautemLayout, mitErsatzversuch } from "../stammdaten/index.ts";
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
async function blattVon({ kontakt, seite }: Kontaktkonto, heute: string, buyer = buyerFrom(kontakt)) {
  const letterhead = await mitEingebautemLayout("rechnung", await loadLetterhead(db, kontakt.letterheadProfileId));
  const { bankverbindungId, letterheadProfileId } = kontakt;
  const seller = await draftSeller(db, await loadCompany(), { bankverbindungId, letterheadProfileId });
  return { ...letterhead, date: heute, language: kontakt.language, seite, seller, buyer };
}

/**
 * Hinter der Laufkundschaft und einem Sammelkontakt stehen viele Kunden, denen niemand einen gemeinsamen Saldo bestätigt. Am
 * Sammelkontakt bekommt ihn der Empfänger der Rechnung `rechnung` über seine eigenen.
 */
function wessenSaldo({ kontakt, seite, konto, offen, empfaenger }: Kontaktkonto, rechnung: string | undefined) {
  if (kontakt.systemkontakt || (kontakt.isSammelkontakt && seite === "lieferant")) return null;
  if (!empfaenger) return { saldo: konto.ende, offen };
  const einer = empfaenger.find((e) => e.offen.some((v) => v.vorgang === rechnung));
  return einer?.buyer ? { saldo: einer.saldo, offen: einer.offen, buyer: einer.buyer } : null;
}

/** null ohne den Kontakt und für eine Saldenbestätigung, die mehrere Kunden mischte */
export async function kontoDatei(id: string, seite: KontoSeite, zeitraum: Zeitraum, format: KontoFormat, heute: string, rechnung?: string) {
  // Eine Bestätigung gilt für einen Tag, der schon war; „bis Jahresende“ meint im laufenden Jahr heute
  const stichtag = zeitraum.bis > heute ? heute : zeitraum.bis;
  const auszug = await kontaktkonto(id, seite, format === "saldenbestaetigung" ? { von: stichtag, bis: stichtag } : zeitraum, heute);
  if (!auszug) return null;
  if (format === "saldenbestaetigung") {
    const wessen = wessenSaldo(auszug, rechnung);
    if (!wessen) return null;
    const blatt = await blattVon(auszug, heute, wessen.buyer);
    const pdf = await mitErsatzversuch({ ...blatt, stichtag, saldo: wessen.saldo, offen: wessen.offen }, buildSaldenbestaetigungPdf);
    return { art: "pdf" as const, pdf: await mitBriefpapier(pdf, blatt), filename: kontoDateiname("saldenbestaetigung", blatt, stichtag, "pdf") };
  }
  const { konto } = auszug;
  const blatt = await blattVon(auszug, heute);
  const filename = kontoDateiname("auszug", blatt, zeitraumImDateinamen(zeitraum), format);
  if (format === "csv") return { art: "csv" as const, csv: alsCsv(auszug), filename };
  const zeilen = konto.zeilen.map((z) => ({ ...z, text: blatt.language === "en" ? z.textEn : z.text }));
  const pdf = mitErsatzversuch({ ...blatt, ...zeitraum, ...konto, zeilen }, buildKontoauszugPdf);
  return { art: "pdf" as const, pdf: await mitBriefpapier(pdf, blatt), filename };
}
