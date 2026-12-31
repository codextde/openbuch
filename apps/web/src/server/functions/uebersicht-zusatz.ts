import { kassenstand } from "../modules/bank/index.ts";
import { kontenAbrufbar } from "../modules/mcp/index.ts";
import { listQuotes } from "../modules/rechnungen/index.ts";

/** Was OpenBuch auf der Übersicht ergänzt; `abrufbar`: ob mindestens ein Konto eine Verbindung zur Bank hat */
export async function uebersichtZusatz(today: string) {
  const [angebote, kasse, abrufbar] = await Promise.all([listQuotes(today), kassenstand(), kontenAbrufbar()]);
  return { angebote, kasse, abrufbar };
}
