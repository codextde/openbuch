import type { Kontenrahmen, SaldenZeile } from "@haben/core";
import { accountName, kontenZurAuswahl } from "./journal.ts";

/**
 * Saldenliste mit allen Konten, die OpenBuch im Kontenrahmen bebucht oder beim Namen kennt, auch den eigenen; ohne Buchung
 * mit leeren Beträgen. Rechnungen und Meldungen lesen weiter saldenliste() ohne diese Zeilen.
 */
export async function mitLeerenKonten(rows: SaldenZeile[], kontenrahmen: Kontenrahmen): Promise<SaldenZeile[]> {
  const bebucht = new Set(rows.filter((r) => r.kontenrahmen === kontenrahmen).map((r) => r.account));
  const leer = Object.keys(await kontenZurAuswahl(kontenrahmen))
    .filter((account) => !bebucht.has(account))
    .map((account) => ({
      kontenrahmen,
      account,
      name: accountName(kontenrahmen, account),
      eroeffnung: 0,
      vortrag: 0,
      soll: 0,
      haben: 0,
      sollJahr: 0,
      habenJahr: 0,
      saldo: 0,
    }));
  return [...rows, ...leer].sort((a, b) => a.account.localeCompare(b.account));
}
