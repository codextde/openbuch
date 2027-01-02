import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import type { PspVerbindung } from "../../components/ZahlungsdienstleisterFormular.tsx";
import { useAction } from "../../lib/use-action.ts";
import { beantworteKartenBuchungenFn, bestaetigeKartenRichtungFn } from "../../server/functions/karten.ts";
import type { AbrufErgebnis } from "../../server/modules/zahlungsdienstleister/index.ts";
import type { Lesartantwort } from "./texte.ts";

type Ergebnis = Awaited<ReturnType<typeof bestaetigeKartenRichtungFn>>;
export type Hindernisse = Ergebnis["hindernisse"];
export type Antwort = { lesart: Lesartantwort["lesart"] } | Parameters<typeof beantworteKartenBuchungenFn>[0]["data"]["antwort"];

/** Schickt eine Antwort zur Richtung; danach lief der Abruf, oder es steht etwas im Weg und nichts ist geändert */
export function useKartenAntwort(verbindung: PspVerbindung, onAbgerufen: (ergebnis: AbrufErgebnis, umgedreht: number) => Promise<unknown>) {
  const bestaetigen = useServerFn(bestaetigeKartenRichtungFn);
  const beantworten = useServerFn(beantworteKartenBuchungenFn);
  const [hindernisse, setHindernisse] = useState<Hindernisse>([]);
  const { busy, notice, run } = useAction();
  const antworte = (antwort: Antwort) =>
    run(async () => {
      setHindernisse([]);
      const { id } = verbindung;
      const r = "lesart" in antwort ? await bestaetigen({ data: { id, lesart: antwort.lesart } }) : await beantworten({ data: { id, antwort } });
      setHindernisse(r.hindernisse);
      if (r.abruf) await onAbgerufen(r.abruf, r.umgedreht);
    });
  return { busy, notice, hindernisse, antworte };
}
export type KartenAntworten = ReturnType<typeof useKartenAntwort>;
