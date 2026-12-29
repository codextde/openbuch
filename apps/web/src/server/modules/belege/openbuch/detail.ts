import type { schema } from "../../../db/index.ts";
import { type ERechnungAmBeleg, eRechnungAmBeleg } from "./e-rechnung.ts";
import { moeglicherVorgaenger } from "./ersetzen.ts";
import { anforderungen } from "./korrektur-anfordern.ts";

/** Was OpenBuch auf der Belegseite dazulegt. Eine Datei, die sich nicht lesen lässt, hält die Seite nicht auf. */
export async function belegZusatz(doc: typeof schema.documents.$inferSelect) {
  return {
    eRechnung: await eRechnungAmBeleg(doc).catch((error: unknown): ERechnungAmBeleg | null => {
      console.error("E-Rechnung am Beleg", error);
      return null;
    }),
    anforderungen: await anforderungen(doc.id),
    vorgaenger: await moeglicherVorgaenger(doc),
  };
}
