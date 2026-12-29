import type { PriceMode } from "@haben/core";
import { useId, useState } from "react";
import type { ArticleOption } from "../../components/ArticleCombobox.tsx";
import type { LineState } from "../../lib/editor-lines.ts";
import { type Angleichung, angeglichen, artikelaenderung, preisText, standGemerkt, zumArtikel } from "./artikelstand.ts";

/** Alte und neue Angaben untereinander; der Text nur, dass er sich geändert hat, mit beiden Fassungen zum Aufklappen */
export function Unterschiede({
  alt,
  neu,
  currency,
  ...angleichung
}: { alt: string; neu: string; currency: string } & Pick<Angleichung, "preis" | "bezeichnung" | "text">) {
  const { preis, bezeichnung, text } = angleichung;
  const [textOffen, setTextOffen] = useState(false);
  return (
    <span className="artikel-unterschiede small">
      {preis && (
        <span>
          Preis <s>{preisText(preis.alt, currency)}</s> <strong>{preisText(preis.neu, currency)}</strong>
        </span>
      )}
      {bezeichnung && (
        <span>
          Bezeichnung <s>{bezeichnung.alt}</s> <strong>{bezeichnung.neu}</strong>
        </span>
      )}
      {text && (
        <span>
          Text geändert.{" "}
          <button type="button" className="link-button" aria-expanded={textOffen} onClick={() => setTextOffen(!textOffen)}>
            {textOffen ? "Fassungen ausblenden" : "Fassungen vergleichen"}
          </button>
        </span>
      )}
      {text && textOffen && (
        <span className="artikel-fassungen">
          <span>
            <span className="muted">{alt}</span>
            <span className="artikel-text">{text.alt || "ohne Text"}</span>
          </span>
          <span>
            <span className="muted">{neu}</span>
            <span className="artikel-text">{text.neu || "ohne Text"}</span>
          </span>
        </span>
      )}
    </span>
  );
}

/**
 * Hinweis über den Positionen, wenn sich ihre Artikel seit dem Einfügen geändert haben: je Position alt und neu, zum
 * Übernehmen angehakt, außer die Position war schon von Hand geändert. Beide Knöpfe merken den neuen Stand, der Hinweis
 * kommt also erst mit der nächsten Änderung am Artikel wieder
 */
export function ArtikelAenderungen(props: {
  lines: LineState[];
  aendern: (update: (prev: LineState[]) => LineState[]) => void;
  nummern: readonly string[];
  articles: readonly ArticleOption[];
  language: "de" | "en";
  mode: PriceMode | null;
  currency: string;
}) {
  const { lines, aendern, nummern, articles, language, mode, currency } = props;
  const titel = useId();
  /** Abweichend von der Vorgabe an- oder abgehakt */
  const [umgestellt, setUmgestellt] = useState<ReadonlySet<number>>(new Set());
  const offen = lines.flatMap((line, i) => {
    const aenderung = artikelaenderung(zumArtikel(line), articles, language, mode);
    return aenderung ? [{ line, nummer: nummern[i]!, aenderung, gewaehlt: umgestellt.has(line.key) === aenderung.vonHand }] : [];
  });
  if (offen.length === 0) return null;
  const anzahl = offen.filter(({ gewaehlt }) => gewaehlt).length;
  const uebernehmen = (keys: ReadonlySet<number>) => {
    const jeKey = new Map(offen.map(({ line, aenderung }) => [line.key, aenderung]));
    aendern((prev) =>
      prev.map((line) => {
        const aenderung = jeKey.get(line.key);
        if (!aenderung) return line;
        return standGemerkt(keys.has(line.key) ? angeglichen(line, aenderung) : line, aenderung.article, language);
      }),
    );
    setUmgestellt(new Set());
  };
  return (
    <section className="banner banner-info artikel-aenderungen" aria-labelledby={titel}>
      <p id={titel}>
        <strong>
          {offen.length === 1 ? "Ein Artikel hat sich geändert, seit er hier steht." : `${offen.length} Artikel haben sich geändert, seit sie hier stehen.`}
        </strong>{" "}
        Was soll hier gelten?
      </p>
      <ul>
        {offen.map(({ line, nummer, aenderung, gewaehlt }) => (
          <li key={line.key}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={gewaehlt}
                onChange={() =>
                  setUmgestellt((prev) => (prev.has(line.key) ? new Set([...prev].filter((key) => key !== line.key)) : new Set([...prev, line.key])))
                }
              />
              <span>
                Pos. {nummer} {line.description}
                {aenderung.vonHand && <span className="muted"> (hier von Hand geändert)</span>}
              </span>
            </label>
            <Unterschiede alt="Hier" neu="Artikel" currency={currency} {...aenderung} />
          </li>
        ))}
      </ul>
      <div className="actions">
        <button type="button" className="btn btn-sm" onClick={() => uebernehmen(new Set())}>
          Alles so lassen
        </button>
        {anzahl > 0 && (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => uebernehmen(new Set(offen.filter(({ gewaehlt }) => gewaehlt).map(({ line }) => line.key)))}
          >
            {anzahl === offen.length ? "Neue Werte übernehmen" : `${anzahl} von ${offen.length} übernehmen`}
          </button>
        )}
      </div>
    </section>
  );
}
