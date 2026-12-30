import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { errorMessage } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { getKanzleiBuchungstext, saveKanzleiBuchungstext } from "../../server/functions/datev-paket.ts";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Eigener Text dieses Belegs im DATEV-Stapel. Er steht im Formular des Belegs, speichert aber allein: Auch am gebuchten Beleg änderbar */
export function KanzleiBuchungstext({ documentId, nurLesen }: { documentId: string; nurLesen: boolean }) {
  const laden = useServerFn(getKanzleiBuchungstext);
  const speichern = useServerFn(saveKanzleiBuchungstext);
  const [offen, setOffen] = useState(false);
  const [gespeichert, setGespeichert] = useState<string | null>(null);
  const [text, setText] = useState("");
  const { busy, notice, setNotice, run } = useAction();
  useEffect(() => {
    // let: die Antwort zu einem anderen Beleg zählt nicht
    let aktuell = true;
    laden({ data: { documentId } }).then(
      (wert) => {
        if (!aktuell) return;
        setGespeichert(wert);
        setText(wert);
      },
      (error) => aktuell && setNotice({ tone: "danger", text: errorMessage(error), ruhig: true }),
    );
    return () => {
      aktuell = false;
    };
  }, [laden, documentId, setNotice]);

  const sichern = () =>
    void run(async () => {
      const neu = await speichern({ data: { documentId, text } });
      setGespeichert(neu);
      setText(neu);
    }, "Gespeichert.");

  // Felder erst mit dem geladenen Text: Im zugeklappten Abschnitt liefe der Übergang von gesperrt zu frei nie zu Ende
  return (
    <EinklappAbschnitt
      id="kanzlei-buchungstext"
      titel="Buchungstext für die Kanzlei"
      kurz={gespeichert || undefined}
      offen={offen}
      onOffen={setOffen}
      ebene={2}
    >
      {gespeichert !== null && (
        <>
          <Field label="Buchungstext" hint="Steht im DATEV-Export statt Nummer und Lieferant, höchstens 60 Zeichen. Ändert die Buchung nicht.">
            {(control) => (
              <input
                {...control}
                value={text}
                disabled={nurLesen}
                maxLength={60}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  // Enter schickte sonst das Formular des Belegs ab
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  sichern();
                }}
              />
            )}
          </Field>
          {!nurLesen && (
            <div className="actions">
              <button type="button" className="btn btn-sm" disabled={busy || text === gespeichert} onClick={sichern}>
                Text speichern
              </button>
            </div>
          )}
        </>
      )}
      <NoticeBanner notice={notice} />
    </EinklappAbschnitt>
  );
}
