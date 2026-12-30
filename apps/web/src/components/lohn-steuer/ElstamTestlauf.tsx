import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { elstamTestlaufFn } from "../../server/functions/lohn-steuer.ts";
import { Accordion } from "../Accordion.tsx";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { type ElstamDaten, steuerklasseText } from "./elstam.ts";

/** Amtliche Nachricht mit Testmerker gegen die Simulation; zum Prüfen der Angaben, gesendet wird nichts */
export function ElstamTestlauf({ data }: { data: ElstamDaten }) {
  const personen = data.personen.filter((p) => p.steuerId);
  const testen = useServerFn(elstamTestlaufFn);
  const { busy, notice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const [id, setId] = useState(personen[0]?.id ?? "");
  const [ergebnis, setErgebnis] = useState<Awaited<ReturnType<typeof testen>> | null>(null);
  const [art, setArt] = useState<"anmeldung" | "abmeldung">("anmeldung");
  if (personen.length === 0) return null;
  function absenden(event: FormEvent) {
    event.preventDefault();
    setErgebnis(null);
    void run(async () => {
      const person = personen.find((p) => p.id === id);
      setErgebnis(await testen({ data: { employeeId: id, art, hauptarbeitgeber: person?.werte.steuerklasse !== 6 } }));
    });
  }
  return (
    <section className="card">
      <Accordion inKarte>
        <EinklappAbschnitt id="elstam-testlauf" titel="Testlauf" kurz="Simulation" offen={offen} onOffen={setOffen}>
          <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>
              OpenBuch baut die amtliche Nachricht mit den Angaben der Person und lässt eine Simulation antworten. Sie trägt den Testmerker und verlässt diesen
              Server nicht; das Finanzamt erfährt davon nichts.
            </p>
            <form noValidate className="actions" style={{ alignItems: "end" }} onSubmit={absenden}>
              <Field label="Person">
                {(control) => (
                  <select {...control} value={id} onChange={(e) => setId(e.target.value)}>
                    {personen.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Nachricht">
                {(control) => (
                  <select {...control} value={art} onChange={(e) => setArt(e.target.value as typeof art)}>
                    <option value="anmeldung">Anmeldung</option>
                    <option value="abmeldung">Abmeldung</option>
                  </select>
                )}
              </Field>
              <button type="submit" className="btn" disabled={busy}>
                Testen
              </button>
            </form>
            <NoticeBanner notice={notice} />
            {ergebnis && <Ergebnis ergebnis={ergebnis} />}
          </div>
        </EinklappAbschnitt>
      </Accordion>
    </section>
  );
}

function Ergebnis({ ergebnis }: { ergebnis: Awaited<ReturnType<typeof elstamTestlaufFn>> }) {
  const { liste, xml } = ergebnis;
  const [ansehen, setAnsehen] = useState(false);
  return (
    <div className="stack" role="status">
      <strong>Antwort der Simulation</strong>
      <ul className="small" style={{ margin: 0 }}>
        {liste.personen.map((p) => (
          <li key={p.idnr}>
            {p.hinweise.map((h) => h.text).join(" ")}
            {p.merkmale.map((m) => ` Ab ${formatDate(m.gueltigAb)} Steuerklasse ${steuerklasseText(m.steuerklasse)} (erfundener Wert).`)}
          </li>
        ))}
      </ul>
      <Accordion inKarte>
        <EinklappAbschnitt id="elstam-nachricht" titel="Nachricht in XML" ebene={4} offen={ansehen} onOffen={setAnsehen}>
          <pre className="mono small" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>
            {xml.replaceAll("><", ">\n<")}
          </pre>
        </EinklappAbschnitt>
      </Accordion>
    </div>
  );
}
