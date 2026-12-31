import type { Abschnitt } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Formular } from "../../components/sv-meldeportal/Formular.tsx";
import { useAction } from "../../lib/use-action.ts";
import { getKapgPortalliste } from "../../server/functions/annual.ts";

export const MEIN_ELSTER = "https://www.elster.de/eportal/formulare-leistungen/alleformulare";

const NAME = { kst: "Körperschaftsteuererklärung", gewst: "Gewerbesteuererklärung" } as const;

/** Ohne eigene Hersteller-ID: jedes Feld der Erklärung mit Zeile und Wert zum Eintragen in Mein ELSTER, auf Klick geladen */
export function KapgPortalliste({ form, year }: { form: "kst" | "gewst"; year: number }) {
  const laden = useServerFn(getKapgPortalliste);
  const { busy, notice, run, setNotice } = useAction();
  const [liste, setListe] = useState<Abschnitt[] | null>(null);
  const id = useId();
  return (
    <section className="card stack" aria-labelledby={id} style={{ gap: 8 }}>
      <h3 id={id} style={{ margin: 0 }}>
        In Mein ELSTER eintragen
      </h3>
      <p className="small muted" style={{ margin: 0 }}>
        Ohne eigene Hersteller-ID gibst du in <NewTabLink href={MEIN_ELSTER}>Mein ELSTER</NewTabLink> ab: Formular „{NAME[form]} {year}“ öffnen, die Werte
        übertragen, prüfen und absenden. Summen, die das Formular selbst rechnet, vergleichst du nur.
      </p>
      {liste ? (
        <Formular abschnitte={liste} />
      ) : (
        <div className="actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const antwort = await laden({ data: { form, year } });
                if (antwort.liste) setListe(antwort.liste);
                else setNotice({ tone: "danger", text: antwort.problem ?? "Für dieses Jahr gibt es keine Liste." });
              })
            }
          >
            Ausfüllliste zeigen
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}
