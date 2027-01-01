import { ACCOUNTS, addDays, gewinnermittlungImJahr, type Kontenrahmen } from "@haben/core";
import { buildDatevBuchungsstapel } from "@haben/import";
import { erstesJahrNachWechsel, firmaImJahr, ladeEuerVortrag, ledgerRange, saldenvortraege } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { DatevExportError } from "./datev-fehler.ts";
import { datevKontenangaben } from "./datev-optionen.ts";

/**
 * Ob es für das Jahr Eröffnungswerte als eigenen Stapel gibt: immer bei EÜR. Bei Bilanzierung führt DATEV die Bestände selbst ins
 * nächste Jahr, nur nach einem Wechsel des Kontenrahmens nicht: Das alte Jahr steht dort auf anderen Nummern.
 */
export async function gibtEroeffnungswerte(year: number): Promise<boolean> {
  const company = await firmaImJahr(year);
  if (gewinnermittlungImJahr(company, year) !== "bilanz") return true;
  return erstesJahrNachWechsel(ledgerRange(wirtschaftsjahrEinstellung(company), year).from, company.kontenrahmen);
}

async function bestaende(year: number, beginn: string): Promise<{ kontenrahmen: Kontenrahmen; salden: ReadonlyMap<string, number> } | null> {
  const euer = await ladeEuerVortrag({ from: beginn, to: addDays(beginn, 1) });
  if (euer || !(await gibtEroeffnungswerte(year))) return euer;
  const { kontenrahmen, balances: salden } = await saldenvortraege(beginn);
  return { kontenrahmen, salden };
}

/**
 * Bestände zum Beginn des Jahres als eigener Buchungsstapel gegen 9000, für eine Kanzlei, die neu beginnt oder abstimmt, und nach
 * einem Wechsel des Kontenrahmens. Nicht festgeschrieben, denn hier sind sie gerechnet und nicht gebucht.
 */
export async function datevEroeffnungswerte(year: number, now: Date): Promise<{ bytes: Uint8Array; filename: string; warnings: string[] }> {
  const company = await loadCompany();
  if (!company.datevBeraterNr || !company.datevMandantNr) throw new DatevExportError("Berater- und Mandantennummer fehlen.");
  const beginn = ledgerRange(wirtschaftsjahrEinstellung(company), year).from;
  const vortrag = await bestaende(year, beginn);
  if (!vortrag)
    throw new DatevExportError(
      "Bei Bilanzierung stehen die Eröffnungswerte als Eröffnungsbuchung im Buchungsstapel. Einen eigenen Stapel gibt es nur für das erste Jahr nach einem Wechsel des Kontenrahmens.",
    );
  const { kontenrahmen, salden } = vortrag;
  const gegenkonto = ACCOUNTS[kontenrahmen].saldenvortrag;
  const zeile = (account: string, saldo: number) => ({
    account,
    debit: Math.max(saldo, 0),
    credit: Math.max(-saldo, 0),
    taxCode: null,
    kost1: null,
    kost2: null,
  });
  const eintraege = [...salden]
    .filter(([account]) => account !== gegenkonto)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([account, saldo]) => ({
      date: beginn,
      description: "Eröffnungswert",
      voucher: "EB",
      lines: [zeile(account, saldo), zeile(gegenkonto, -saldo)],
      locked: false,
    }));
  if (eintraege.length === 0) throw new DatevExportError(`Zum Beginn von ${year} gibt es keine Bestände.`);
  const { bytes, warnings } = buildDatevBuchungsstapel(
    {
      beraterNr: company.datevBeraterNr,
      mandantNr: company.datevMandantNr,
      fiscalYearStart: beginn,
      dateFrom: beginn,
      dateTo: beginn,
      description: `Eröffnungswerte ${year}`,
      kontenrahmen,
      createdAt: now,
      ...(await datevKontenangaben(kontenrahmen)),
    },
    eintraege,
  );
  return { bytes, filename: `EXTF_Buchungsstapel_${year}-Eroeffnungswerte.csv`, warnings };
}
