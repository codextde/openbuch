import { type Cents, VERKAUF_BEENDET } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useRef, useState } from "react";
import { errorMessage, fehlerFelder } from "../../lib/format.ts";
import type { LaufenderVerkauf, VerkaufZeile } from "../../server/modules/ladenkasse/index.ts";
import { aendereMengeFn, bezahleFn, brichVerkaufAbFn, erfasseWareFn, streicheWareFn } from "../../server/functions/ladenkasse.ts";
import { kassenfehler, mitZweitemVersuch } from "./verbindung.ts";

/*
 * Der laufende Verkauf auf dem Bildschirm. Jede Zeile geht sofort an den Server, steht aber schon da, bevor er antwortet.
 * Die Anfragen laufen nacheinander: Der Server beginnt mit der ersten den Vorgang, die nächsten hängen sich an ihn.
 */

export type NeueWare =
  | { art: "artikel"; artikelId: string; text: string; preis: Cents; steuer: VerkaufZeile["steuer"] }
  | { art: "code"; code: string }
  | { art: "frei"; text: string; preis: Cents; steuer: VerkaufZeile["steuer"] };

/** Zeilen derselben Ware zeigt der Bildschirm als eine */
export interface Warenzeile {
  schluessel: string;
  ids: string[];
  text: string;
  stueck: number;
  einzelpreis: Cents;
  betrag: Cents;
  steuer: VerkaufZeile["steuer"];
}

export function warenzeilen(zeilen: readonly VerkaufZeile[]): Warenzeile[] {
  const gruppen = new Map<string, Warenzeile>();
  for (const z of zeilen) {
    const schluessel = JSON.stringify([z.text, z.einzelpreis, z.steuer]);
    const da = gruppen.get(schluessel);
    gruppen.set(schluessel, {
      schluessel,
      ids: [...(da?.ids ?? []), z.id],
      text: z.text,
      stueck: (da?.stueck ?? 0) + z.menge / 1000,
      einzelpreis: z.einzelpreis,
      betrag: (da?.betrag ?? 0) + z.betrag,
      steuer: z.steuer,
    });
  }
  return [...gruppen.values()];
}

const wasFuerServer = (ware: NeueWare) => {
  if (ware.art === "artikel") return { art: ware.art, artikelId: ware.artikelId };
  return ware.art === "code" ? ware : { art: ware.art, text: ware.text, betrag: ware.preis, steuer: ware.steuer };
};

const vorlaeufig = (id: string, ware: NeueWare, menge: number): VerkaufZeile[] =>
  ware.art === "code"
    ? []
    : [{ id, text: ware.text, menge: menge * 1000, einheit: "Stk.", einzelpreis: ware.preis, betrag: menge * ware.preis, steuer: ware.steuer }];

export function useVerkauf(kasseId: string, anfang: LaufenderVerkauf | null) {
  const router = useRouter();
  const [vorgangId, setVorgangId] = useState(() => anfang?.id ?? crypto.randomUUID());
  const [zeilen, setZeilen] = useState<VerkaufZeile[]>(anfang?.zeilen ?? []);
  const [fehler, setFehler] = useState<string | null>(null);
  const schlange = useRef<Promise<unknown>>(Promise.resolve());
  /** Zeilen, deren Anfrage noch läuft oder wartet */
  const wartend = useRef(new Set<string>());
  /** Der Server kennt den Vorgang; ohne ihn gibt es nichts abzubrechen */
  const begonnen = useRef(anfang !== null);
  /** Kennung des Verkaufs, zu dem die Anfragen in der Schlange gehören */
  const aktuell = useRef(vorgangId);
  const [erfasse, aendere, streiche, bezahle, brichAb] = [
    useServerFn(erfasseWareFn),
    useServerFn(aendereMengeFn),
    useServerFn(streicheWareFn),
    useServerFn(bezahleFn),
    useServerFn(brichVerkaufAbFn),
  ];

  /** Reiht eine Anfrage ein. Die Antwort ersetzt, was der Bildschirm schon zeigt; scheitert sie, zeigt er wieder den Stand davor */
  function sende(anfrage: (vorgangId: string) => Promise<LaufenderVerkauf>, zurueck: (jetzt: VerkaufZeile[]) => VerkaufZeile[]): void {
    const vorgang = aktuell.current;
    setFehler(null);
    schlange.current = schlange.current.then(async () => {
      // Steht der Verkauf beim Server schon fest, gehen die Anfragen hinter ihm nicht mehr hinaus
      if (aktuell.current !== vorgang) return;
      try {
        const stand = await mitZweitemVersuch(() => anfrage(vorgang));
        begonnen.current = true;
        const bekannt = new Set(stand.zeilen.map((z) => z.id));
        // Was noch in der Schlange steht, kennt der Server nicht und bleibt hinter seinem Stand stehen
        setZeilen((jetzt) => [...stand.zeilen, ...jetzt.filter((z) => wartend.current.has(z.id) && !bekannt.has(z.id))]);
      } catch (error) {
        if (beende(error)) return;
        setZeilen(zurueck);
        setFehler(kassenfehler(error, "Lade die Seite neu, bevor du kassierst."));
      }
    });
  }

  /** Den Verkauf gibt es beim Server nicht mehr, etwa nach Mitternacht: Der Warenkorb ist leer, und der Grund bleibt stehen */
  function beende(error: unknown): boolean {
    if (!fehlerFelder(error).includes(VERKAUF_BEENDET)) return false;
    bezahlt();
    setFehler(errorMessage(error));
    return true;
  }

  function nimmAuf(ware: NeueWare, menge = 1): void {
    const id = crypto.randomUUID();
    wartend.current.add(id);
    setZeilen((jetzt) => [...jetzt, ...vorlaeufig(id, ware, menge)]);
    sende(
      (vorgang) =>
        erfasse({ data: { kasseId, vorgangId: vorgang, position: { id, menge: menge * 1000, was: wasFuerServer(ware) } } }).finally(() =>
          wartend.current.delete(id),
        ),
      (jetzt) => jetzt.filter((z) => z.id !== id),
    );
  }

  function setzeMenge(zeile: Warenzeile, stueck: number): void {
    const davor = zeilen;
    const neueId = crypto.randomUUID();
    const [erste] = zeilen.filter((z) => zeile.ids.includes(z.id));
    if (!erste) return;
    const neu = stueck > 0 ? [{ ...erste, id: neueId, menge: stueck * 1000, betrag: stueck * erste.einzelpreis }] : [];
    setZeilen((jetzt) => jetzt.flatMap((z) => (z.id === erste.id ? neu : zeile.ids.includes(z.id) ? [] : [z])));
    sende(
      (vorgang) =>
        stueck > 0
          ? aendere({ data: { vorgangId: vorgang, positionIds: zeile.ids, menge: stueck, neueId } })
          : streiche({ data: { vorgangId: vorgang, positionIds: zeile.ids } }),
      () => davor,
    );
  }

  /** Wartet, bis alles beim Server ist: Erst dann steht die Summe fest, die der Kunde zahlt */
  const ruhig = () => schlange.current;

  function leere(): void {
    begonnen.current = false;
    wartend.current.clear();
    aktuell.current = crypto.randomUUID();
    setVorgangId(aktuell.current);
    setZeilen([]);
  }

  function bezahlt(): void {
    leere();
    void router.invalidate();
  }

  async function kassiere(zahlart: "bar" | "karte", summe: Cents, gegeben: Cents | null, ohneGeraet = "") {
    await ruhig();
    const beleg = await bezahle({ data: { vorgangId, zahlart, summe, gegeben, ohneGeraet } });
    bezahlt();
    return beleg;
  }

  async function verwirf(): Promise<void> {
    await ruhig();
    if (begonnen.current) await brichAb({ data: vorgangId });
    leere();
    void router.invalidate();
  }

  return {
    waren: warenzeilen(zeilen),
    summe: zeilen.reduce<Cents>((summe, z) => summe + z.betrag, 0),
    fehler,
    setFehler,
    nimmAuf,
    setzeMenge,
    kassiere,
    /** Für das Kartengerät: die Kennung des Verkaufs, sobald der Server alle Zeilen hat */
    fertigErfasst: () => ruhig().then(() => vorgangId),
    bezahlt,
    beende,
    verwirf,
  };
}
