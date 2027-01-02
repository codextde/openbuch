import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Combobox } from "../../components/Combobox.tsx";
import { Field } from "../../components/Field.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { searchOptions } from "../../lib/combobox.ts";
import { useAction } from "../../lib/use-action.ts";
import { setzeKassentastenFn } from "../../server/functions/ladenkasse-einrichten.ts";
import type { Einrichtung } from "./TseEinrichten.tsx";

type Artikel = Einrichtung["artikel"];

const verschoben = (ids: readonly string[], von: number, nach: number): string[] => {
  const neu = ids.filter((_, i) => i !== von);
  neu.splice(nach, 0, ids[von]!);
  return neu;
};

/** Welche Artikel an der Kasse eine eigene Taste haben, in welcher Reihenfolge; alle anderen findet die Suche und der Scanner */
export function Tasten({ artikel, ohneNullsteuer }: { artikel: Artikel; ohneNullsteuer: Einrichtung["ohneNullsteuer"] }) {
  const router = useRouter();
  const setze = useServerFn(setzeKassentastenFn);
  const { busy, notice, run } = useAction();
  const [ids, setIds] = useState(() =>
    artikel
      .filter((a) => a.taste !== null)
      .toSorted((a, b) => a.taste! - b.taste!)
      .map((a) => a.id),
  );
  const je = new Map(artikel.map((a) => [a.id, a]));
  const ohne = artikel.filter((a) => !ids.includes(a.id));
  const [suche, setSuche] = useState("");
  const speichern = () => run(() => setze({ data: ids }).then(() => router.invalidate()), "Die Tasten sind gespeichert.");
  return (
    <section className="card stack" aria-labelledby="lk-tasten">
      <h2 id="lk-tasten" style={{ margin: 0 }}>
        Tasten
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        Was du oft verkaufst, bekommt eine Taste. Alle anderen Artikel findest du über die Suche und den Scanner, dafür trägst du beim Artikel die GTIN ein.
        Artikel ohne Preis, mit Nachlass oder mit einer Umsatzsteuer, die die Kasse nicht kennt, fehlen hier.
      </p>
      {ohneNullsteuer.length > 0 && (
        <p className="banner banner-warn" style={{ margin: 0 }}>
          <span>
            Die Kasse verkauft {ohneNullsteuer.length === 1 ? "einen Artikel" : `${ohneNullsteuer.length} Artikel`} mit 0 % Umsatzsteuer noch nicht:{" "}
            {ohneNullsteuer
              .slice(0, 5)
              .map((a) => a.text)
              .join(", ")}
            {ohneNullsteuer.length > 5 && " und weitere"}. Wähle bei jedem unter „Warum 0 %?“ den Nullsteuersatz oder die Steuerbefreiung.{" "}
            <Link to="/artikel">Zu den Artikeln</Link>
          </span>
        </p>
      )}
      <ol className="lk-liste">
        {ids.map((id, i) => {
          const a = je.get(id);
          if (!a) return null;
          return (
            <li key={id}>
              <div>
                <strong>{a.text}</strong>
                <span className="small muted">{formatEuro(a.preis)}</span>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  disabled={i === 0}
                  aria-label={`${a.text} nach vorn`}
                  onClick={() => setIds(verschoben(ids, i, i - 1))}
                >
                  <Icon name="arrow-up" />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon"
                  disabled={i === ids.length - 1}
                  aria-label={`${a.text} nach hinten`}
                  onClick={() => setIds(verschoben(ids, i, i + 1))}
                >
                  <Icon name="arrow-down" />
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-icon btn-danger"
                  aria-label={`Taste ${a.text} entfernen`}
                  onClick={() => setIds(ids.filter((x) => x !== id))}
                >
                  <Icon name="trash" />
                </button>
              </div>
            </li>
          );
        })}
      </ol>
      {ohne.length > 0 && (
        <Field label="Artikel hinzufügen">
          {(feld) => (
            <Combobox
              {...feld}
              value={suche}
              onInput={setSuche}
              search={() => searchOptions(ohne, suche, (a) => [a.text, a.nummer, a.gtin])}
              describe={(a) => ({ key: a.id, label: a.text, meta: formatEuro(a.preis) })}
              onPick={(a) => {
                setIds([...ids, a.id]);
                setSuche("");
              }}
            />
          )}
        </Field>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void speichern()}>
          Tasten speichern
        </button>
      </div>
    </section>
  );
}
