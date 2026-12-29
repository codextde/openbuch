import type { PriceMode } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useEffect, useState } from "react";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import { ArticleForm } from "../../components/ArticleForm.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { LineState } from "../../lib/editor-lines.ts";
import { ohnePflichtwerte } from "../../lib/pflichtfelder.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { getArtikelZurPosition, uebernimmInArtikel } from "../../server/functions/openbuch-artikel.ts";
import { type Angleichung, abweichung, artikelDer, preisFuerArtikel, preisText, standGemerkt, zumArtikel } from "./artikelstand.ts";

// Der Artikel hinter einer Position, ohne den Beleg zu verlassen: öffnen und bearbeiten, oder Preis und Texte der Position
// in ihn übernehmen. Übernommen wird nur auf Nachfrage; still ändert eine Position ihren Artikel nie

interface Kontext {
  lines: LineState[];
  aendern: (update: (prev: LineState[]) => LineState[]) => void;
  articles: ArticleOption[];
  language: "de" | "en";
  /** Preisart des Belegs; null ohne ausgewiesene Umsatzsteuer, dann gilt der Preis wie am Artikel */
  mode: PriceMode | null;
  currency: string;
}

export function useArtikelAnPosition(kontext: Kontext): { aktionen: (line: LineState) => ActionMenuItem[]; dialoge: ReactNode } {
  const { articles, language, mode } = kontext;
  const pflegt = useRecht("kontakte");
  const [offen, setOffen] = useState<{ was: "ansehen" | "uebernehmen"; line: LineState; article: ArticleOption } | null>(null);
  const schliessen = () => setOffen(null);
  return {
    aktionen(line) {
      const article = !pflegt || line.kaution ? undefined : artikelDer(line, articles);
      if (!article) return [];
      return [
        { key: "artikel-oeffnen", label: "Artikel öffnen", trenner: true, onSelect: () => setOffen({ was: "ansehen", line, article }) },
        ...(abweichung(zumArtikel(line), article, language, mode)
          ? [{ key: "artikel-uebernehmen", label: "In den Artikel übernehmen", onSelect: () => setOffen({ was: "uebernehmen", line, article }) }]
          : []),
      ];
    },
    dialoge: offen && (
      <FormDialog
        open
        seitlich={offen.was === "ansehen"}
        title={offen.was === "ansehen" ? "Artikel bearbeiten" : `In den Artikel „${offen.article.description}“ übernehmen?`}
        onClose={schliessen}
      >
        {offen.was === "ansehen" ? (
          <ArtikelFormular id={offen.article.id} onDone={schliessen} />
        ) : (
          <InArtikelUebernehmen {...kontext} line={offen.line} article={offen.article} onDone={schliessen} />
        )}
      </FormDialog>
    ),
  };
}

type Geladen = Awaited<ReturnType<typeof getArtikelZurPosition>>;

/** Lädt den ganzen Artikel erst beim Öffnen: Die Auswahl im Editor kennt die interne Notiz nicht */
function ArtikelFormular({ id, onDone }: { id: string; onDone: () => void }) {
  const laden = useServerFn(getArtikelZurPosition);
  const { notice, run } = useAction();
  const [geladen, setGeladen] = useState<Geladen | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal je Artikel
  useEffect(() => {
    void run(async () => setGeladen(await laden({ data: id })));
  }, [id]);
  if (!geladen) return <div className="form-dialog-message">{notice ? <NoticeBanner notice={notice} /> : <p role="status">Artikel wird geladen …</p>}</div>;
  const { article, customers } = geladen;
  return (
    <>
      {article.note && (
        <p className="artikel-notiz">
          <span className="small muted">Interne Notiz</span>
          {article.note}
        </p>
      )}
      <ArticleForm inDialog article={article} customers={customers} units={[article.unit]} onDone={onDone} />
    </>
  );
}

const FELDER = [
  ["preis", "Preis"],
  ["bezeichnung", "Bezeichnung"],
  ["text", "Text zur Position"],
] as const satisfies readonly (readonly [keyof Angleichung, string])[];
type Feld = (typeof FELDER)[number][0];

function InArtikelUebernehmen(props: Kontext & { line: LineState; article: ArticleOption; onDone: () => void }) {
  const { line, article, language, mode, currency, aendern, onDone } = props;
  const router = useRouter();
  const speichern = useServerFn(uebernimmInArtikel);
  const { busy, notice, run } = useAction();
  const diff = abweichung(zumArtikel(line), article, language, mode);
  const [ohne, setOhne] = useState<readonly Feld[]>([]);
  const gewaehlt = (feld: Feld) => !ohne.includes(feld) && diff?.[feld] != null;
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!diff) return;
    const en = language === "en";
    const preis = gewaehlt("preis") && diff.preis ? preisFuerArtikel(diff.preis.alt, article, mode) : {};
    const bezeichnung = gewaehlt("bezeichnung") ? line.description.trim() : undefined;
    const text = gewaehlt("text") ? ohnePflichtwerte(line.detail, article.requiredFields).trim() : undefined;
    const patch = {
      ...preis,
      ...(bezeichnung === undefined ? {} : en ? { descriptionEn: bezeichnung } : { description: bezeichnung }),
      ...(text === undefined ? {} : en ? { detailEn: text } : { detail: text }),
    };
    const fertig = await run(async () => {
      await speichern({ data: { id: article.id, patch } });
      // Die Position trägt schon, was jetzt am Artikel steht; ihr gemerkter Stand zieht nach
      aendern((prev) => prev.map((l) => (l.key === line.key ? standGemerkt(l, { ...article, ...patch }, language) : l)));
      await router.invalidate();
    });
    if (fertig) onDone();
  }
  return (
    <form noValidate onSubmit={onSubmit} aria-label="In den Artikel übernehmen">
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <p>Der Artikel bekommt diese Angaben aus der Position. Sie gelten für neue Positionen; andere Belege bleiben, wie sie sind.</p>
        {FELDER.map(([feld, name]) => {
          const werte = diff?.[feld];
          if (!werte) return null;
          const zeigen = (wert: typeof werte.alt) => (typeof wert === "string" ? wert || "leer" : preisText(wert, currency));
          return (
            <div key={feld} className="artikel-feld">
              <label className="checkbox">
                <input
                  type="checkbox"
                  checked={!ohne.includes(feld)}
                  onChange={(event) => setOhne((prev) => (event.target.checked ? prev.filter((f) => f !== feld) : [...prev, feld]))}
                />
                {name}
              </label>
              <span className="artikel-unterschiede small">
                <span className="artikel-text">
                  <s>{zeigen(werte.neu)}</s>
                </span>
                <span className="artikel-text">
                  <strong>{zeigen(werte.alt)}</strong>
                </span>
              </span>
            </div>
          );
        })}
        <NoticeBanner notice={notice} />
      </fieldset>
      <div className="actions">
        <button type="button" className="btn" onClick={onDone}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy || !FELDER.some(([feld]) => gewaehlt(feld))}>
          Übernehmen
        </button>
      </div>
    </form>
  );
}
