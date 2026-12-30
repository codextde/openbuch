import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { Notice } from "../../lib/use-action.ts";
import { useAction } from "../../lib/use-action.ts";
import { gleicheVorlagenAn, type getGeaenderteVorlagen } from "../../server/functions/openbuch-belegstand.ts";
import { Unterschiede } from "./ArtikelAenderungen.tsx";

export type GeaenderteVorlage = Awaited<ReturnType<typeof getGeaenderteVorlagen>>[number];

/** Hat sich ein Preis geändert, zählt der; sonst nur Bezeichnung oder Text */
export const aenderungsMerkmal = ({ positionen }: GeaenderteVorlage) => (positionen.some(({ preis }) => preis) ? "Preise geändert" : "Artikel geändert");

/** Über der Liste der wiederkehrenden Rechnungen: Vorlagen mit geänderten Artikeln auf einmal angleichen */
export function SerienAngleichen({ vorlagen, onDone }: { vorlagen: readonly GeaenderteVorlage[]; onDone: (notice: Notice) => void }) {
  const [offen, setOffen] = useState(false);
  if (vorlagen.length === 0) return null;
  return (
    <div className="banner banner-info serien-angleichen">
      <span>
        {vorlagen.length === 1 ? "In einer Vorlage haben sich Artikel" : `In ${vorlagen.length} Vorlagen haben sich Artikel`} geändert. Die nächsten Rechnungen
        nennen noch die alten Angaben.
      </span>
      <button type="button" className="btn btn-sm" onClick={() => setOffen(true)}>
        Ansehen und übernehmen
      </button>
      <FormDialog open={offen} title="Neue Preise und Texte übernehmen" onClose={() => setOffen(false)}>
        <Auswahl
          vorlagen={vorlagen}
          onAbbrechen={() => setOffen(false)}
          onDone={(notice) => {
            setOffen(false);
            onDone(notice);
          }}
        />
      </FormDialog>
    </div>
  );
}

function Auswahl({ vorlagen, onAbbrechen, onDone }: { vorlagen: readonly GeaenderteVorlage[]; onAbbrechen: () => void; onDone: (notice: Notice) => void }) {
  const router = useRouter();
  const angleichen = useServerFn(gleicheVorlagenAn);
  const { busy, notice, run } = useAction();
  /** Nur von Hand geänderte Positionen: Da entscheidet man in der Vorlage */
  const waehlbar = vorlagen.filter(({ positionen }) => positionen.some(({ vonHand }) => !vonHand));
  const [ohne, setOhne] = useState<readonly string[]>([]);
  const ids = waehlbar.filter(({ id }) => !ohne.includes(id)).map(({ id }) => id);
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    await run(async () => {
      const anzahl = await angleichen({ data: { ids } });
      await router.invalidate({ sync: true });
      onDone({ tone: "ok", text: anzahl === 1 ? "Eine Vorlage angeglichen." : `${anzahl} Vorlagen angeglichen.` });
    });
  }
  return (
    <form noValidate onSubmit={onSubmit} aria-label="Neue Preise und Texte übernehmen">
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <p>Von Hand geänderte Positionen bleiben, wie sie sind. Über sie entscheidest du in der Vorlage.</p>
        <ul className="serien-auswahl">
          {vorlagen.map(({ id, name, positionen }) => (
            <li key={id}>
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={ids.includes(id)}
                  disabled={!waehlbar.some((vorlage) => vorlage.id === id)}
                  onChange={(event) => setOhne((prev) => (event.target.checked ? prev.filter((key) => key !== id) : [...prev, id]))}
                />
                <strong>{name}</strong>
              </label>
              {positionen.map(({ position, name: bezeichnung, vonHand, ...unterschied }) => (
                <div key={position}>
                  <span className="serien-position small">
                    Pos. {position} {bezeichnung}
                    {vonHand && <span className="muted"> (von Hand geändert, bleibt)</span>}
                  </span>
                  <Unterschiede alt="Vorlage" neu="Artikel" currency="EUR" {...unterschied} />
                </div>
              ))}
            </li>
          ))}
        </ul>
        <NoticeBanner notice={notice} />
      </fieldset>
      <div className="actions">
        <button type="button" className="btn" onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || ids.length === 0}>
          {ids.length === 1 ? "1 Vorlage angleichen" : `${ids.length} Vorlagen angleichen`}
        </button>
      </div>
    </form>
  );
}
