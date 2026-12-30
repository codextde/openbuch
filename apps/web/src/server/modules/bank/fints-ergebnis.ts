import type { BankConnectionAccount } from "../../db/schema.ts";
import { nichtGeholteKonten } from "../abrufprotokoll/index.ts";
import { kontoFehler } from "./eb-abrufstand.ts";
import type { Abruf } from "./fints-abruf.ts";
import { mitAbrufstand } from "./konto-uebernahme.ts";

export type Abrufstatus = "aktiv" | "tan" | "fehler";

/**
 * Die Konten mit Abrufstand und Ergebnis des Laufs für ihre Karte; der Fehler des vorigen Laufs entfällt. Ein Ausfall steht an jedem
 * Konto, das der Lauf nicht geholt hat, eine Ablehnung an allen, denn sie hält die ganze Verbindung an.
 */
export function mitErgebnis(
  jetzt: BankConnectionAccount[],
  { accounts, konten, bezug }: Pick<Abruf, "accounts" | "konten" | "bezug">,
  fehler: string | null,
  status: Abrufstatus | null,
): BankConnectionAccount[] {
  const gescheitert = new Set((status === "fehler" ? konten : nichtGeholteKonten(konten, bezug)).map((k) => k.kontoId));
  const danach = accounts.map(({ lastError: _voriger, ...k }) => ({
    ...k,
    ...(fehler !== null && gescheitert.has(k.bankAccountId) && kontoFehler(fehler)),
  }));
  return mitAbrufstand(jetzt, danach);
}
