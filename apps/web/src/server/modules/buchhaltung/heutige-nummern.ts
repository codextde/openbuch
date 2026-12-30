import type { Kontenrahmen, SaldenZeile } from "@haben/core";
import { ladeKontoUebersetzung } from "../eigene-konten/index.ts";
import { accountName } from "./journal.ts";

/** `gebucht`: die Nummer, die im Journal steht, wenn die Zeile eine andere zeigt */
export type SaldenZeileHeute = SaldenZeile & { gebucht?: string };

/**
 * Saldenliste eines Jahres aus dem früheren Kontenrahmen mit den Nummern des heutigen. Das Journal bleibt, wie es ist; ein Konto ohne
 * eindeutige Entsprechung behält seine Nummer.
 */
export async function inHeutigenNummern(rows: readonly SaldenZeile[], heute: Kontenrahmen): Promise<SaldenZeileHeute[]> {
  const uebersetze = { SKR03: await ladeKontoUebersetzung("SKR03", heute), SKR04: await ladeKontoUebersetzung("SKR04", heute) };
  return rows
    .map((r) => {
      const neu = r.kontenrahmen === heute ? null : uebersetze[r.kontenrahmen](r.account);
      return neu === null ? r : { ...r, kontenrahmen: heute, account: neu, name: accountName(heute, neu), gebucht: r.account };
    })
    .sort((a, b) => a.account.localeCompare(b.account));
}
