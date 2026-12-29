import { ASSET_ACCOUNTS, istDatevSteuerkonto, istSteuerkonto, type Kontenrahmen } from "@haben/core";
import { datevAutomatik, datevOhneSteuer } from "./datev-automatikkonten.ts";

/*
 * Welche Konten im Stapel unter der Nummer der Kanzlei stehen dürfen. DATEV hängt Steuer und Kennzahl der Voranmeldung an die Nummer: Unter
 * einer anderen bliebe ein Bruttobetrag ohne Steuer, oder DATEV rechnete sie ein zweites Mal heraus.
 */

/** Erlöse ohne Automatik der Steuer, an deren Nummer die Zeile der Voranmeldung hängt: steuerfrei, 0 %, § 13b, Ausland (DATEV-Kontenrahmen 2026) */
const KENNZAHL: Record<Kontenrahmen, readonly (readonly [number, number])[]> = {
  SKR03: [
    [8100, 8189],
    [8290, 8290],
    [8320, 8339],
  ],
  SKR04: [
    [4100, 4189],
    [4290, 4290],
    [4320, 4339],
  ],
};

function traegtKennzahl(kontenrahmen: Kontenrahmen, konto: string): boolean {
  const { ausfuhr, igLieferung } = ASSET_ACCOUNTS[kontenrahmen].verkauf;
  return konto === ausfuhr || konto === igLieferung || KENNZAHL[kontenrahmen].some(([von, bis]) => Number(konto) >= von && Number(konto) <= bis);
}

/** Konto in OpenBuch → Konto bei der Steuerberatung */
export type Kontozuordnung = ReadonlyMap<string, string>;

/** Bei mehr Stellen gilt die Funktion der ersten vier: 840000 ist 8400 */
const sachkontoVon = (ziel: string): string => /^\d{4}/.exec(ziel)?.[0] ?? ziel;

/** Wonach DATEV die Steuer rechnet: das Konto in der Datei, also das der Kanzlei. Personenkonten bleiben, sie werden nie zugeordnet */
export function sachkontoImStapel(konto: string, konten: Kontozuordnung | undefined): string {
  const ziel = konten?.get(konto);
  return ziel === undefined ? konto : sachkontoVon(ziel);
}

/** Warum ein Konto nicht unter der Nummer der Kanzlei hinausgehen kann; null, wenn es geht */
export function datevZuordnungProblem(kontenrahmen: Kontenrahmen, konto: string, ziel: string): string | null {
  for (const [nummer, sachkonto] of [
    [konto, konto],
    [ziel, sachkontoVon(ziel)],
  ] as const) {
    if (datevAutomatik(kontenrahmen, sachkonto) !== null)
      return `${nummer} ist in DATEV ein Automatikkonto: Die Steuer hängt an der Nummer. Es lässt sich nicht zuordnen.`;
    if (istDatevSteuerkonto(kontenrahmen, sachkonto) || istSteuerkonto(kontenrahmen, sachkonto))
      return `${nummer} ist ein Steuerkonto, auf das DATEV selbst bucht. Es lässt sich nicht zuordnen.`;
    if (traegtKennzahl(kontenrahmen, sachkonto))
      return `An ${nummer} erkennt DATEV die Zeile der Umsatzsteuer-Voranmeldung. Das Konto lässt sich nicht zuordnen.`;
  }
  if (datevOhneSteuer(kontenrahmen, sachkontoVon(ziel)) && !datevOhneSteuer(kontenrahmen, konto))
    return `Auf ${ziel} rechnet DATEV keine Steuer, auf ${konto} schon. Nimm ein Konto derselben Art.`;
  return null;
}

/** Der Stapel nimmt keine Zuordnung an, die in DATEV die Steuer verändert; die Oberfläche lehnt sie schon beim Speichern ab */
export function pruefeZuordnungen(kontenrahmen: Kontenrahmen, konten: Kontozuordnung = new Map()): void {
  for (const [konto, ziel] of konten) {
    const problem = datevZuordnungProblem(kontenrahmen, konto, ziel);
    if (problem) throw new Error(problem);
  }
}
