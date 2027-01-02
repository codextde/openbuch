import { withActor } from "../../../db/actor.ts";
import { ladenkasseTsePruefungen, type Pruefanlass } from "../../../db/openbuch/ladenkasse.ts";
import { fehlertext } from "../../../fehlertext.ts";
import { LadenkasseError } from "../fehler.ts";
import { pruefeSignatur } from "../signatur/pruefen.ts";
import { mitGrenze } from "./grenze.ts";
import type { TseEnde, TseStart, TseVerbindung } from "./schnittstelle.ts";
import type { TseRow } from "./verbinden.ts";

/*
 * Bevor eine Kasse an einer TSE hängt, muss diese für genau diese Kasse signieren, und die Signatur muss zu dem Schlüssel
 * passen, den ihr Zertifikat nennt. Erst das zeigt, dass Zugang, PIN und Kennung stimmen und dass die TSE den Schlüssel
 * wirklich besitzt. Jeder Versuch steht danach fest, auch der gescheiterte; die Datenbank nimmt eine Kasse nur mit einem
 * gelungenen. Bei der TSE ist das ein „SonstigerVorgang“ (DSFinV-K 2.4, Anhang I) ohne Beleg an der Kasse.
 */

export const PRUEFUNG = { art: "SonstigerVorgang", daten: "OpenBuch prüft diese TSE, kein Verkauf" } as const;

const GRENZE = 20_000;
/** So weit dürfen Kasse und TSE auseinandergehen */
export const UHREN_ABWEICHUNG = 5 * 60_000;

export interface Pruefauftrag {
  actor: string;
  tse: TseRow;
  verbindung: TseVerbindung;
  kasse: { tseKennung: string; seriennummer: string };
  anlass: Pruefanlass;
  uhr?: () => Date;
}

function maengel(tse: TseRow, kasse: string, ende: TseEnde, serverzeit: Date): string | null {
  const ergebnis = pruefeSignatur(
    {
      kasse,
      vorgangsdaten: ende.vorgangsdaten,
      transaktion: ende.transaktion,
      zaehler: ende.zaehler,
      start: ende.startzeit.toISOString(),
      ende: ende.zeit.toISOString(),
      algorithmus: tse.algorithmus!,
      zeitformat: tse.zeitformat!,
      signatur: ende.signatur,
      schluessel: tse.schluessel!,
    },
    PRUEFUNG.art,
  );
  if (ergebnis === "ungueltig") return "Die Signatur der TSE passt nicht zu ihrem Zertifikat. OpenBuch nimmt diese TSE nicht.";
  if (ergebnis === "nicht_pruefbar")
    return `OpenBuch kann Signaturen dieser TSE nicht nachrechnen (${tse.algorithmus}, ${tse.zeitformat}) und nimmt sie nicht.`;
  if (Math.abs(ende.zeit.getTime() - serverzeit.getTime()) > UHREN_ABWEICHUNG)
    return "Die Uhr der TSE und die deines Servers gehen mehr als fünf Minuten auseinander. Stell die Uhr des Servers richtig.";
  return null;
}

export async function signiereZurPruefung({ actor, tse, verbindung, kasse, anlass, uhr = () => new Date() }: Pruefauftrag): Promise<void> {
  const halteFest = (werte: Pick<typeof ladenkasseTsePruefungen.$inferInsert, "gelungen" | "fehler" | "transaktion" | "zaehler" | "zeit" | "signatur">) =>
    withActor(actor, (tx) =>
      tx.insert(ladenkasseTsePruefungen).values({ tseId: tse.id, kasse: kasse.seriennummer, anlass, zeitpunkt: uhr(), createdBy: actor, ...werte }),
    );
  const vorgang = { id: crypto.randomUUID(), kasseId: kasse.tseKennung, seriennummer: kasse.seriennummer };
  const lauf: { start?: TseStart; ende?: TseEnde } = {};
  const fehler = await (async () => {
    lauf.start = await mitGrenze(GRENZE, (signal) => verbindung.starte(vorgang, signal));
    lauf.ende = await mitGrenze(GRENZE, (signal) => verbindung.beende(vorgang, lauf.start!, PRUEFUNG, signal));
    return maengel(tse, kasse.seriennummer, lauf.ende, uhr());
  })().catch(fehlertext);
  const transaktion = lauf.start?.transaktion ?? null;
  if (fehler !== null || !lauf.ende) {
    await halteFest({ gelungen: false, fehler: fehler ?? "", transaktion });
    throw new LadenkasseError(fehler ?? "Die TSE hat nicht signiert.");
  }
  await halteFest({ gelungen: true, transaktion, zaehler: lauf.ende.zaehler, zeit: lauf.ende.zeit, signatur: lauf.ende.signatur });
}
