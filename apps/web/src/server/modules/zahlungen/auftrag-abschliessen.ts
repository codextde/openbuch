import { fintsVerwerfen } from "../bank/index.ts";
import { abgebrochenOderUnklar, auftragLaden, schrittFesthalten } from "./auftrag-stand.ts";
import { klaerungsHindernis } from "./klaerung.ts";
import { ZahlungError } from "./zahlung-error.ts";

/** Verwirft einen Auftrag, solange die Bank nichts ausführt; wartet sie auf die Freigabe in der App, bleibt er unklar */
export async function auftragAbbrechen(actor: string, { id, vorgang }: { id: string; vorgang?: string | undefined }): Promise<{ unklar: boolean }> {
  if (vorgang) fintsVerwerfen(actor, vorgang);
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand === "gesendet") throw new ZahlungError("OpenBuch spricht gerade mit der Bank. Warte auf ihre Antwort.");
  const neu = schritt.stand === "vorbereitet" ? { stand: "abgebrochen" as const, meldung: "Nicht gesendet." } : abgebrochenOderUnklar(schritt);
  await schrittFesthalten(actor, auftrag, neu);
  return { unklar: neu.stand === "unklar" };
}

/** Entscheidet über einen unklaren Auftrag; das macht immer die Person, nie OpenBuch */
export async function auftragKlaeren(actor: string, { id, ausgefuehrt }: { id: string; ausgefuehrt: boolean }, now = new Date()): Promise<void> {
  const { auftrag, schritt } = await auftragLaden(id);
  if (schritt.stand !== "unklar") throw new ZahlungError("Dieser Auftrag ist nicht mehr unklar. Lade die Seite neu.");
  const hindernis = ausgefuehrt ? null : await klaerungsHindernis(actor, auftrag, schritt.createdAt, now);
  if (hindernis) throw new ZahlungError(hindernis);
  await schrittFesthalten(actor, auftrag, { stand: ausgefuehrt ? "ausgefuehrt" : "nicht_ausgefuehrt", meldung: "Von Hand geklärt." });
}
