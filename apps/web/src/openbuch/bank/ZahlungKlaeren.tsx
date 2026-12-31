import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { copyText } from "../../lib/zwischenablage.ts";
import { getBankschreiben } from "../../server/functions/bankschreiben.ts";

const ARTEN = {
  nachweis: "Zahlung nachweisen",
  rueckruf: "Überweisung zurückrufen",
  lastschrift: "Lastschrift zurückgeben",
  unbeauftragt: "Zahlung ist nicht von mir",
  karte: "Kartenzahlung reklamieren",
} as const;
type Art = keyof typeof ARTEN;
type Schreiben = Awaited<ReturnType<typeof getBankschreiben>>;

/** Zahlungsnachweis und das, was nur die Bank kann: der Text dafür mit allen Angaben des Umsatzes, die Frist und die nächsten Schritte */
export function ZahlungKlaeren({ id, abgang, laedt }: { id: string; abgang: boolean; laedt: boolean }) {
  const laden = useServerFn(getBankschreiben);
  const { busy, notice, setNotice, run } = useAction();
  const [offen, setOffen] = useState(false);
  const [art, setArt] = useState<Art | "">("");
  const [schreiben, setSchreiben] = useState<Schreiben | null>(null);
  function onArt(neu: Art | "") {
    setArt(neu);
    setSchreiben(null);
    setNotice(null);
    if (neu) void run(async () => setSchreiben(await laden({ data: { id, art: neu } })));
  }

  // Ein Eingang lässt sich nur nachweisen, da gibt es nichts zu wählen. Lädt schon ein anderer Umsatz, gälte das Schreiben dem alten
  if (!abgang || !offen || laedt)
    return (
      <div className="rueckfragen-panel">
        {abgang || laedt ? (
          <button type="button" className="btn btn-sm" disabled={laedt} onClick={() => setOffen(true)}>
            {abgang ? "Nachweisen oder reklamieren" : ARTEN.nachweis}
          </button>
        ) : (
          <a className="btn btn-sm" href={`/api/bankschreiben/${id}?art=nachweis`} download>
            {ARTEN.nachweis}
          </a>
        )}
      </div>
    );
  return (
    <section className="stack rueckfragen-panel" aria-label="Nachweis und Schreiben an die Bank" style={{ gap: 12 }}>
      <Field label="Nachweis oder Schreiben an die Bank">
        {(control) => (
          <select {...control} autoFocus value={art} aria-busy={busy || undefined} onChange={(e) => onArt(e.target.value as Art | "")}>
            <option value="">Nichts gewählt</option>
            {(Object.keys(ARTEN) as Art[]).map((a) => (
              <option key={a} value={a}>
                {ARTEN[a]}
              </option>
            ))}
          </select>
        )}
      </Field>
      {schreiben && art !== "" && (
        <>
          {schreiben.bis && (
            <p style={{ margin: 0 }}>
              {schreiben.abgelaufen ? "Die Frist ist am " : "Frist: bis "}
              <strong>{formatDate(schreiben.bis)}</strong>
              {schreiben.abgelaufen && " abgelaufen. Frag die Bank trotzdem."}
            </p>
          )}
          <ul className="small" style={{ margin: 0, paddingInlineStart: "1.2em" }}>
            {schreiben.hinweise.map((h) => (
              <li key={h}>{h}</li>
            ))}
          </ul>
          <div className="actions">
            <a className="btn" href={`/api/bankschreiben/${id}?art=${art}`} download>
              Als PDF
            </a>
            <button
              type="button"
              className="btn"
              onClick={async () =>
                setNotice(
                  (await copyText(schreiben.text)) ? { tone: "ok", text: "Text kopiert." } : { tone: "danger", text: "Kopieren ging nicht. Nimm das PDF." },
                )
              }
            >
              Text kopieren
            </button>
          </div>
        </>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}
