import { type KassenSteuer, kassenSteuerSummen, tseVorgangsdaten, TSE_ABBRUCH_DATEN } from "@haben/core";
import { withActor } from "../../../db/actor.ts";
import type { Tx } from "../../../db/index.ts";
import { type KassenZahlung, ladenkasseBons, ladenkasseBonSteuern, ladenkasseBonZahlungen, ladenkasseZahlversuche } from "../../../db/openbuch/ladenkasse.ts";
import { LadenkasseError } from "../fehler.ts";
import { geltendeKartenzahlung, pruefeOhneKarte } from "../karte/lesen.ts";
import {
  type BonRow,
  geltendePositionen,
  ladeBon,
  ladeKasse,
  ladeVorgang,
  ladeZahlversuch,
  offenerAusfall,
  type SchrittRow,
  type VorgangRow,
} from "./lesen.ts";
import { gibAuf, signiereEnde, verlangeAnnahme } from "./signieren.ts";

/*
 * Aus einem bezahlten oder abgebrochenen Vorgang wird ein Beleg. Zuerst steht fest, was signiert wird (Zahlversuch), dann
 * signiert die TSE, dann entsteht der Beleg. Stürzt der Server dazwischen ab, macht `vollende` mit genau denselben
 * Angaben weiter.
 */

export type Abschlussart = { ergebnis: "beleg"; zahlungen: KassenZahlung[]; gegeben: number | null; ohneGeraet?: string } | { ergebnis: "abbruch" };

const summeVon = (werte: readonly { betrag: number }[]) => werte.reduce((summe, w) => summe + w.betrag, 0);

/** Hält fest, womit der Vorgang endet; danach ändert sich an seinen Zeilen nichts mehr */
export async function merkeZahlversuch(tx: Tx, actor: string, vorgang: VorgangRow, art: Abschlussart, jetzt: Date): Promise<void> {
  const karteBelastet = (await geltendeKartenzahlung(vorgang.id, tx))?.stand === "bezahlt";
  if (!karteBelastet || art.ergebnis === "abbruch" || art.zahlungen.some((z) => z.art !== "Unbar")) await pruefeOhneKarte(tx, vorgang.id);
  const werte = { vorgangId: vorgang.id, beendetAm: jetzt, createdBy: actor };
  if (art.ergebnis === "abbruch") {
    await tx.insert(ladenkasseZahlversuche).values({ ...werte, ergebnis: "abbruch", summe: 0, zahlungen: [], vorgangsdaten: TSE_ABBRUCH_DATEN });
    return;
  }
  const positionen = await geltendePositionen(vorgang.id, tx);
  if (positionen.length === 0) throw new LadenkasseError("Es ist nichts erfasst.");
  const summe = summeVon(positionen);
  if (summeVon(art.zahlungen) !== summe) throw new LadenkasseError("Der Betrag hat sich geändert. Prüfe die Summe und bezahle noch einmal.");
  const zahlungen = art.zahlungen.filter((z) => z.betrag !== 0);
  await tx.insert(ladenkasseZahlversuche).values({
    ...werte,
    ergebnis: "beleg",
    summe,
    gegeben: art.gegeben,
    zahlungen,
    ohneGeraet: art.ohneGeraet ?? "",
    vorgangsdaten: tseVorgangsdaten("Beleg", kassenSteuerSummen(positionen), zahlungen),
  });
}

export interface Vollendung {
  /** Was der Beginn bei der TSE eben ergeben hat; sonst fragt sie ihn selbst */
  begonnen?: SchrittRow;
  /** Nur beim Wechsel der TSE: Lehnt die alte den letzten offenen Vorgang ab, endet er ohne Signatur */
  aufgeben?: boolean;
}

/** Signiert und schreibt den Beleg zu einem Vorgang, dessen Ende feststeht. Gibt es ihn schon, passiert nichts */
export async function vollende(actor: string, vorgangId: string, jetzt: Date, { begonnen, aufgeben = false }: Vollendung = {}): Promise<BonRow> {
  const schonDa = await ladeBon(vorgangId);
  if (schonDa) return schonDa;
  const vorgang = await ladeVorgang(vorgangId);
  const versuch = await ladeZahlversuch(vorgangId);
  if (!vorgang || !versuch) throw new LadenkasseError("Der Verkauf ist noch nicht bezahlt.");
  const { kasse, tse } = await ladeKasse(vorgang.kasseId);
  const schritt = await signiereEnde({ actor, kasse, tse, vorgang, jetzt }, versuch.vorgangsdaten, begonnen);
  if (!aufgeben) verlangeAnnahme(schritt, "Erfasst ist er, sein Beleg entsteht, sobald sie wieder annimmt.");
  return withActor(actor, async (tx) => {
    if (schritt.abgelehnt) await gibAuf(tx, schritt);
    const ausfall = schritt.gelungen ? undefined : await offenerAusfall(tse.id, tx);
    const [bon] = await tx
      .insert(ladenkasseBons)
      .values({
        vorgangId,
        ergebnis: versuch.ergebnis,
        beendetAm: versuch.beendetAm,
        summe: versuch.summe,
        gegeben: versuch.gegeben,
        vorgangsdaten: versuch.vorgangsdaten,
        createdBy: actor,
        ...(schritt.gelungen ? { schrittId: schritt.id } : { ausfallId: ausfall?.id ?? null }),
      })
      .returning();
    if (versuch.ergebnis === "beleg") {
      const steuern = kassenSteuerSummen((await geltendePositionen(vorgangId, tx)) satisfies { steuer: KassenSteuer; betrag: number }[]);
      await tx.insert(ladenkasseBonSteuern).values(steuern.map((s) => ({ vorgangId, ...s })));
      if (versuch.zahlungen.length > 0)
        await tx
          .insert(ladenkasseBonZahlungen)
          .values(versuch.zahlungen.map((z, i) => ({ vorgangId, zeile: i + 1, art: z.art, name: z.name, betrag: z.betrag })));
    }
    return bon!;
  });
}
