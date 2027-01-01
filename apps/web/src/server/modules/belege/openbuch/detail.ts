import type { schema } from "../../../db/index.ts";
import { sichtDerAnfrage } from "../../../rechte/sicht.ts";
import { abbuchungenZuBelegen } from "../../bank/index.ts";
import { type ERechnungAmBeleg, eRechnungAmBeleg } from "./e-rechnung.ts";
import { moeglicherVorgaenger } from "./ersetzen.ts";
import { anforderungen } from "./korrektur-anfordern.ts";
import { belegOriginale, seitenHindernis } from "./seiten.ts";
import { weitereDateien } from "./weitere-dateien.ts";

/** Was OpenBuch auf der Belegseite dazulegt. Eine Datei, die sich nicht lesen lässt, hält die Seite nicht auf. */
export async function belegZusatz(doc: typeof schema.documents.$inferSelect) {
  return {
    eRechnung: await eRechnungAmBeleg(doc).catch((error: unknown): ERechnungAmBeleg | null => {
      console.error("E-Rechnung am Beleg", error);
      return null;
    }),
    anforderungen: await anforderungen(doc.id),
    vorgaenger: await moeglicherVorgaenger(doc),
    dateien: await weitereDateien(doc.id),
    // Schon bezahlt und als eigene Ausgabe gebucht: vor dem Buchen und Bezahlen zu klären
    gebuchteZahlungen: sichtDerAnfrage()("bank") ? ((await abbuchungenZuBelegen([doc.id])).get(doc.id) ?? []).filter((a) => a.gebuchtAls !== null) : [],
    originale: await belegOriginale(doc.id),
    seitenBearbeitbar: seitenHindernis(doc) === null && (doc.mimeType === "application/pdf" || doc.mimeType.startsWith("image/")),
  };
}
