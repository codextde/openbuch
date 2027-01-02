import { db } from "../../db/index.ts";
import { type AktuellerAusfall, aktuelleAusfaelle, ausfallMeldung } from "../ladenkasse/index.ts";
import { benachrichtige, type Meldung } from "./melden.ts";
import { personen } from "./personen.ts";

/*
 * Fällt die TSE einer Ladenkasse aus, erfährt es der Inhaber gleich und nicht erst, wenn er die Seite öffnet: einmal je Ausfall
 * und noch einmal, wenn er länger als einen Tag dauert. Verkauft wird solange weiter.
 */

const meldung = (ausfall: AktuellerAusfall): Meldung => ({
  art: "kasse",
  schluessel: `kasse:${ausfall.id}${ausfall.ueberEinenTag ? ":tag" : ""}`,
  ...ausfallMeldung(ausfall),
  pfad: "/ladenkasse",
});

/** Jede Minute, vor dem Versand */
export async function meldeLadenkasse(jetzt = new Date()): Promise<void> {
  const ausfaelle = await aktuelleAusfaelle(jetzt);
  if (ausfaelle.length === 0) return;
  // Die Ladenkasse öffnen auch Kassierer; kümmern muss sich, wer sie einrichtet
  const ids = (await personen()).filter(({ oeffnet }) => oeffnet("/ladenkasse/einrichten")).map(({ id }) => id);
  await db.transaction(async (tx) => {
    for (const ausfall of ausfaelle) await benachrichtige(tx, ids, meldung(ausfall));
  });
}
