import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useState } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { holeBelegpflege } from "../../server/functions/kontaktpflege.ts";
import { AufgabeDialog } from "../aufgaben/AufgabeDialog.tsx";
import { AufgabenListe } from "../aufgaben/AufgabenListe.tsx";
import { useIntern } from "../rechte/use-recht.tsx";
import type { Bezug } from "./arten.ts";
import { Kommentare } from "./Kommentare.tsx";

type Stand = Awaited<ReturnType<typeof holeBelegpflege>>;

/**
 * Karte „Kommentare und Aufgaben“ am Beleg, nur für Zugänge der Firma. Sie lädt sich selbst: So braucht die Seite des Belegs nur eine
 * Zeile, und ein Kommentar lädt weder das PDF noch ein halb ausgefülltes Formular neu.
 */
export function Belegpflege({ bezug, titel }: { bezug: Bezug; titel: string }) {
  return useIntern() ? <Karte key={bezug.id} bezug={bezug} titel={titel} /> : null;
}

function Karte({ bezug, titel }: { bezug: Bezug; titel: string }) {
  const hole = useServerFn(holeBelegpflege);
  const { notice, run } = useAction();
  const [stand, setStand] = useState<Stand | null>(null);
  const [neueAufgabe, setNeueAufgabe] = useState(false);
  const [schreiben, setSchreiben] = useState(false);
  const { art, id } = bezug;
  const lade = useCallback(async () => setStand(await hole({ data: { art, id } })), [hole, art, id]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Beleg, `run` ist bei jedem Zeichnen neu
  useEffect(() => void run(lade), [lade]);
  return (
    <section className="card stack" id="kommentare" aria-labelledby="kommentare-heading">
      <div className="aufgaben-kopf">
        <h2 id="kommentare-heading">Kommentare und Aufgaben</h2>
        <div className="aufgaben-neu">
          {!schreiben && <AddButton onClick={() => setSchreiben(true)}>Kommentar</AddButton>}
          <AddButton onClick={() => setNeueAufgabe(true)}>Aufgabe</AddButton>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      {stand && stand.aufgaben.length > 0 && <AufgabenListe aufgaben={stand.aufgaben} heute={stand.heute} ohne="beleg" onGeaendert={lade} />}
      {stand && (stand.kommentare.length > 0 || schreiben) && (
        <Kommentare
          bezug={bezug}
          kommentare={stand.kommentare}
          zugaenge={stand.zugaenge}
          onGeaendert={lade}
          feld={{ offen: schreiben, onFertig: () => setSchreiben(false) }}
        />
      )}
      {neueAufgabe && <AufgabeDialog aufgabe={null} vorgabe={{ beleg: { ...bezug, titel } }} onClose={() => setNeueAufgabe(false)} onGespeichert={lade} />}
    </section>
  );
}
