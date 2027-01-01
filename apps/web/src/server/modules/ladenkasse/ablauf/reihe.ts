import { jeFirma } from "../../../firmen/kontext.ts";

/*
 * Arbeiten an einer Kasse nacheinander: Beginn bei der TSE, Bezahlen und Abschließen derselben Kasse überholen sich nicht.
 * Gilt für diesen Prozess; zwei Prozesse hält die Datenbank auseinander (Sperre der Kasse, eine Signatur je Vorgang).
 */

const reihen = jeFirma(() => new Map<string, Promise<unknown>>());

export function inReihe<T>(kasseId: string, arbeit: () => Promise<T>): Promise<T> {
  const davor = reihen.get(kasseId) ?? Promise.resolve();
  const jetzt = davor.then(arbeit, arbeit);
  const ende = jetzt.then(
    () => undefined,
    () => undefined,
  );
  reihen.set(kasseId, ende);
  return jetzt;
}
