import { formatEuro, inCents } from "@haben/core";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../../db/actor.ts";
import { ladenkasseKartenzahlungen } from "../../../db/openbuch/ladenkasse-karte.ts";
import { geltendePositionen, ladeVorgang, ladeZahlversuch, sperreKasse } from "../ablauf/lesen.ts";
import { verkaufBeendet } from "../ablauf/fortsetzen.ts";
import { inReihe } from "../ablauf/reihe.ts";
import { beendeLiegengelassenen, beginneVorDemKassieren, bezahle } from "../ablauf/verkauf.ts";
import { LadenkasseError } from "../fehler.ts";
import { anbieterZu } from "./anbieter.ts";
import { beendeKartenzahlung, type Kartenergebnis, klaere, ladeMitGeraet } from "./klaeren.ts";
import { geraetDerKasse, type KartenzahlungRow, ladeKartenzahlung, pruefeOhneKarte } from "./lesen.ts";
import { KarteAbgelehntError } from "./schnittstelle.ts";

/*
 * Bezahlen am Kartengerät. Die Zahlung steht in der Datenbank, bevor das Gerät sie bekommt: Nach einem Absturz fragt die
 * Kasse den Anbieter, statt die Karte noch einmal zu belasten. Erst seine Bestätigung macht aus dem Verkauf einen Beleg.
 */

export const starteKartenzahlungSchema = z.object({
  id: z.uuid(),
  vorgangId: z.uuid(),
  /** Summe auf dem Bildschirm */
  summe: inCents(z.number().int().min(1, "0,00 € lassen sich nicht mit Karte bezahlen.")),
});

type Kartenauftrag = z.output<typeof starteKartenzahlungSchema>;

/** Dieselbe Kennung mit einem anderen Betrag oder Verkauf: Davon weiß das Gerät nichts */
function pruefeWiederholung(zahlung: KartenzahlungRow, { vorgangId, summe }: Kartenauftrag): void {
  if (zahlung.vorgangId === vorgangId && zahlung.betrag === summe) return;
  throw new LadenkasseError(`Am Kartengerät läuft diese Zahlung über ${formatEuro(zahlung.betrag)}, nicht über ${formatEuro(summe)}. Lade die Seite neu.`);
}

/** Legt die Zahlung an; false, wenn es sie schon gibt */
const merkeBeginn = (actor: string, { id, vorgangId, summe }: Kartenauftrag, kasseId: string, geraetId: string, jetzt: Date) =>
  withActor(actor, async (tx) => {
    await sperreKasse(tx, kasseId);
    const schon = await ladeKartenzahlung(id, tx);
    if (schon) {
      pruefeWiederholung(schon, { id, vorgangId, summe });
      return false;
    }
    await pruefeOhneKarte(tx, vorgangId);
    const positionen = await geltendePositionen(vorgangId, tx);
    if (positionen.reduce((s, p) => s + p.betrag, 0) !== summe)
      throw new LadenkasseError("Der Betrag hat sich geändert. Prüfe die Summe und bezahle noch einmal.");
    await tx.insert(ladenkasseKartenzahlungen).values({ id, vorgangId, geraetId, betrag: summe, createdBy: actor, createdAt: jetzt });
    return true;
  });

const merkeKennung = (actor: string, id: string) => (kennung: string) =>
  withActor(actor, async (tx) => {
    const k = ladenkasseKartenzahlungen;
    const da = await tx
      .update(k)
      .set({ kennung })
      .where(and(eq(k.id, id), eq(k.stand, "laeuft")))
      .returning({ id: k.id });
    if (da.length === 0) throw new LadenkasseError("Diese Kartenzahlung ist schon beendet.");
  });

export async function starteKartenzahlung(actor: string, input: z.input<typeof starteKartenzahlungSchema>, jetzt = new Date()): Promise<Kartenergebnis> {
  const daten = starteKartenzahlungSchema.parse(input);
  const vorgang = await ladeVorgang(daten.vorgangId);
  if (vorgang?.art !== "verkauf") throw new LadenkasseError("Diesen Verkauf gibt es nicht.");
  const versuch = await ladeZahlversuch(vorgang.id);
  if (versuch) {
    // Dieselbe Zahlung noch einmal geschickt: Der Beleg dazu ist schon da
    const schon = await ladeKartenzahlung(daten.id);
    if (!schon) throw verkaufBeendet(vorgang, versuch);
    pruefeWiederholung(schon, daten);
    return pruefeKartenzahlung(actor, daten.id, jetzt);
  }
  const geraet = await geraetDerKasse(vorgang.kasseId);
  if (!geraet) throw new LadenkasseError("Zu dieser Kasse gehört kein Kartengerät.");
  const anbieter = anbieterZu(geraet);
  await beendeLiegengelassenen(vorgang.id, jetzt);
  await inReihe(vorgang.kasseId, () => beginneVorDemKassieren(actor, vorgang, jetzt));
  if (await merkeBeginn(actor, daten, vorgang.kasseId, geraet.id, jetzt)) {
    try {
      await anbieter.starte({ id: daten.id, betrag: daten.summe, zweck: `Verkauf ${vorgang.nummer}` }, merkeKennung(actor, daten.id));
    } catch (error) {
      if (error instanceof KarteAbgelehntError) return beendeKartenzahlung(actor, daten.id, { stand: "gescheitert", grund: error.message }, jetzt);
      // Der Betrag kann am Gerät stehen, obwohl die Antwort fehlt; darüber entscheidet die nächste Frage oder der Kassierer
      console.warn("Ladenkasse: Auftrag ans Kartengerät", error instanceof Error ? error.message : error);
    }
  }
  return pruefeKartenzahlung(actor, daten.id, jetzt);
}

/** Fragt nach. Ist die Karte belastet, ist der Verkauf danach bezahlt und signiert */
export async function pruefeKartenzahlung(actor: string, id: string, jetzt = new Date()): Promise<Kartenergebnis> {
  const ergebnis = await klaere(actor, id, jetzt);
  if (ergebnis.stand === "bezahlt") await bezahle(actor, { vorgangId: ergebnis.vorgangId, zahlart: "karte", summe: ergebnis.betrag }, jetzt);
  return ergebnis;
}

/** Bittet das Gerät abzubrechen. Hat der Kunde eben noch bezahlt, gilt die Zahlung */
export async function brichKartenzahlungAb(actor: string, id: string, jetzt = new Date()): Promise<Kartenergebnis> {
  const { zahlung, geraet } = await ladeMitGeraet(id);
  if (zahlung.stand !== "laeuft") return pruefeKartenzahlung(actor, id, jetzt);
  const abgelehnt = await anbieterZu(geraet)
    .brichAb(zahlung.kennung)
    .then(
      () => "",
      (error: unknown) => (error instanceof Error ? error.message : String(error)),
    );
  const ergebnis = await pruefeKartenzahlung(actor, id, jetzt);
  return ergebnis.stand === "laeuft" ? { ...ergebnis, hinweis: abgelehnt || ergebnis.hinweis } : ergebnis;
}

export const entscheideKartenzahlungSchema = z.object({ id: z.uuid(), bezahlt: z.boolean() });

/** Der Kassierer hat am Gerät nachgesehen, weil der Anbieter nichts sagt. Weiß er es inzwischen, gilt seine Antwort */
export async function entscheideKartenzahlung(
  actor: string,
  input: z.input<typeof entscheideKartenzahlungSchema>,
  jetzt = new Date(),
): Promise<Kartenergebnis> {
  const { id, bezahlt } = entscheideKartenzahlungSchema.parse(input);
  const { stand } = bezahlt ? await klaere(actor, id, jetzt) : await brichKartenzahlungAb(actor, id, jetzt);
  if (stand === "laeuft" || stand === "unklar") {
    const ende = bezahlt ? ({ stand: "bezahlt" } as const) : ({ stand: "gescheitert", grund: "Am Gerät nicht bezahlt." } as const);
    await beendeKartenzahlung(actor, id, { ...ende, entschiedenVon: actor }, jetzt);
  }
  return pruefeKartenzahlung(actor, id, jetzt);
}
