import type { LetterheadDesign } from "@haben/core";
import { useDesignDraft } from "../../components/DesignPanel.tsx";
import { useDesignSpeichern } from "../../components/GestaltungCards.tsx";
import type { LayoutHints } from "../../components/LayoutHint.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { BlattAbschnitte } from "./BlattAbschnitte.tsx";
import { GestaltungVorschau } from "./GestaltungVorschau.tsx";
import { FREIE_ZAHLEN, useBlattPruefung } from "./use-blatt-pruefung.ts";

/** Folgeseiten, Spalten, Schriftgrößen und Anschrift unter Einstellungen › Beleggestaltung */
export function BlattKarte({ design, hints }: { design: LetterheadDesign; hints?: LayoutHints | undefined }) {
  const draft = useDesignDraft(design);
  const { busy, notice, setNotice, knopf, speichern } = useDesignSpeichern(draft);
  const pruefung = useBlattPruefung(draft.design.blatt, FREIE_ZAHLEN);
  return (
    <section ref={pruefung.form} className="card design-card" aria-labelledby="feinheiten-heading">
      <h2 id="feinheiten-heading">Folgeseiten, Spalten und Schriftgrößen</h2>
      <GestaltungVorschau karte="Folgeseiten, Spalten und Schriftgrößen" design={draft.design} aenderungen={draft.changes} offen />
      <BlattAbschnitte draft={draft} error={pruefung.error} disabled={busy} hints={hints} />
      <div className="actions">
        <button
          ref={knopf}
          type="button"
          className="btn"
          disabled={busy || !draft.dirty}
          onClick={() => (pruefung.check() ? void speichern() : setNotice(null))}
        >
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </section>
  );
}
