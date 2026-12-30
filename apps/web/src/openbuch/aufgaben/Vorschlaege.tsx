import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { daysUntil } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { lehneVorschlagAb } from "../../server/functions/kontaktpflege.ts";
import type { Vorschlag } from "../../server/modules/kontaktpflege/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { AufgabeDialog } from "./AufgabeDialog.tsx";

interface VorschlaegeProps {
  vorschlaege: readonly Vorschlag[];
  heute: string;
  /** Am Kontakt steht der Name schon oben */
  mitKunde?: boolean;
  /** Ohne Angabe lädt die Seite neu */
  onGeaendert?: () => Promise<unknown>;
}

/** Angebote ohne Antwort: nachfassen als Aufgabe übernehmen oder abwählen, dann fragt OpenBuch dazu nicht wieder */
export function Vorschlaege({ vorschlaege, heute, mitKunde = false, onGeaendert }: VorschlaegeProps) {
  const router = useRouter();
  const neuLaden = onGeaendert ?? (() => router.invalidate({ sync: true }));
  const darf = useRecht("verkauf");
  const { busy, notice, run } = useAction();
  const lehneAb = useServerFn(lehneVorschlagAb);
  const [uebernehmen, setUebernehmen] = useState<Vorschlag | null>(null);
  const abwaehlen = ({ quoteId }: Vorschlag) =>
    void run(async () => {
      await lehneAb({ data: { quoteId } });
      await neuLaden();
    });
  if (!darf || (vorschlaege.length === 0 && !notice)) return null;
  return (
    <div>
      <NoticeBanner notice={notice} />
      <ul className="aufgaben">
        {vorschlaege.map((vorschlag) => {
          const { quoteId, number, kunde, issueDate } = vorschlag;
          return (
            <li key={quoteId} className="aufgabe vorschlag">
              <div className="aufgabe-inhalt">
                <p className="aufgabe-frage">
                  <Link to="/angebote/$id" params={{ id: quoteId }}>
                    Angebot {number}
                  </Link>{" "}
                  nachfassen?
                </p>
                <p className="aufgabe-angaben small muted">
                  {mitKunde && <span>{kunde}</span>}
                  <span>{`Seit ${-daysUntil(issueDate)} Tagen ohne Antwort`}</span>
                </p>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  disabled={busy}
                  onClick={() => abwaehlen(vorschlag)}
                  aria-label={`Angebot ${number} nicht nachfassen`}
                >
                  Nein
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  onClick={() => setUebernehmen(vorschlag)}
                  aria-label={`Aufgabe: Angebot ${number} nachfassen`}
                >
                  Aufgabe anlegen
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {uebernehmen && (
        <AufgabeDialog
          aufgabe={null}
          vorgabe={{
            titel: `Angebot ${uebernehmen.number} nachfassen`,
            faelligAm: heute,
            beleg: { art: "angebot", id: uebernehmen.quoteId, titel: `Angebot ${uebernehmen.number}` },
          }}
          onClose={() => setUebernehmen(null)}
          onGespeichert={neuLaden}
        />
      )}
    </div>
  );
}
