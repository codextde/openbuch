import { formatUnitPrice, unitPriceFields } from "@haben/core";
import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { FormattedText } from "../../components/FormattedText.tsx";
import { MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import {
  ARTIKELART_LABEL,
  type ArtikelSortierung,
  type ArtikelSpalte,
  type ArtikelSuche,
  ARTIKEL_SPALTEN,
  ersteRichtung,
  marge,
} from "../../lib/artikel-liste.ts";
import { formatDate } from "../../lib/format.ts";
import type { getArticles } from "../../server/functions/articles.ts";
import { nettoPreis } from "./stammfelder.ts";

export type Artikel = Awaited<ReturnType<typeof getArticles>>[number];

const prozent = new Intl.NumberFormat("de-DE", { style: "percent", maximumFractionDigits: 1 });

function zelle(a: Artikel, spalte: ArtikelSpalte): ReactNode {
  switch (spalte) {
    case "art":
      return ARTIKELART_LABEL[a.kind];
    case "gtin":
      return a.gtin ? <span className="mono">{a.gtin}</span> : null;
    case "einkauf":
      return a.purchasePriceExact === null ? null : formatUnitPrice(unitPriceFields(a.purchasePriceExact));
    case "marge": {
      const anteil = marge(nettoPreis(a, a.taxRate, a.priceIncludesTax), a.purchasePriceExact);
      return anteil === null ? null : prozent.format(anteil);
    }
    case "preis":
      return `${formatUnitPrice(a)}${a.priceIncludesTax ? " brutto" : ""} je ${a.unit}`;
    case "steuer":
      return `${a.taxRate / 100} %`;
    case "geaendert":
      return formatDate(a.updatedAt);
  }
}

const BREITE: Record<ArtikelSpalte, string> = {
  art: "96px",
  gtin: "120px",
  einkauf: "96px",
  marge: "56px",
  preis: "136px",
  steuer: "40px",
  geaendert: "80px",
};
const ZAHL: readonly ArtikelSpalte[] = ["einkauf", "marge", "preis"];
const SORTIERT_NACH: Partial<Record<ArtikelSpalte, ArtikelSortierung>> = { preis: "preis", geaendert: "geaendert" };

/** Spaltenkopf, der sortiert; der zweite Klick dreht die Richtung. Kein aria-sort, die Liste ist keine Tabelle (BankSortierKopf) */
function SortierKopf({ sort, suche, zahl = false, children }: { sort: ArtikelSortierung; suche: ArtikelSuche; zahl?: boolean; children: string }) {
  const aktiv = (suche.sort ?? "nummer") === sort;
  const dir = suche.dir ?? ersteRichtung(sort);
  const naechste = !aktiv ? ersteRichtung(sort) : dir === "auf" ? "ab" : "auf";
  return (
    <Link
      from="/artikel/"
      to="/artikel"
      search={(prev) => ({ ...prev, sort, dir: naechste })}
      resetScroll={false}
      className={`sort-head${zahl ? " num" : ""}${aktiv ? " aktiv" : ""}`}
    >
      {children}
      {aktiv && <span aria-hidden="true">{dir === "auf" ? "\u2191" : "\u2193"}</span>}
      <span className="visually-hidden">{` ${naechste === "auf" ? "aufsteigend" : "absteigend"} sortieren`}</span>
    </Link>
  );
}

interface Props {
  articles: Artikel[];
  spalten: readonly ArtikelSpalte[];
  suche: ArtikelSuche;
  gewaehlt: ReadonlySet<string>;
  busy: boolean;
  onWahl: (gewaehlt: Set<string>) => void;
  onEdit: (article: Artikel) => void;
  onCopy: (article: Artikel) => void;
  onArchive: (articles: Artikel[], archived: boolean) => void;
  onDelete: (articles: Artikel[]) => void;
}

export function ArtikelListe({ articles, spalten, suche, gewaehlt, busy, onWahl, onEdit, onCopy, onArchive, onDelete }: Props) {
  const gezeigt = ARTIKEL_SPALTEN.filter(([key]) => spalten.includes(key));
  const spur = `var(--check-spalte) minmax(0, 1fr) ${gezeigt.map(([key]) => BREITE[key]).join(" ")} 152px`;
  const alle = articles.every((a) => gewaehlt.has(a.id));
  const umschalten = (id: string) => {
    const neu = new Set(gewaehlt);
    if (!neu.delete(id)) neu.add(id);
    onWahl(neu);
  };
  return (
    <div className="table" style={{ "--artikel-spur": spur } as Record<string, string>}>
      <div className="table-row head artikel-zeile">
        <input
          type="checkbox"
          className="row-check"
          aria-label="Alle gezeigten auswählen"
          checked={alle}
          ref={(kasten) => {
            if (kasten) kasten.indeterminate = !alle && gewaehlt.size > 0;
          }}
          onChange={() => onWahl(new Set(alle ? [] : articles.map((a) => a.id)))}
        />
        <div className="artikel-kopf">
          <SortierKopf sort="bezeichnung" suche={suche}>
            Bezeichnung
          </SortierKopf>
          <SortierKopf sort="nummer" suche={suche}>
            Nummer
          </SortierKopf>
        </div>
        {gezeigt.map(([key, label]) => {
          const sort = SORTIERT_NACH[key];
          const zahl = ZAHL.includes(key);
          if (!sort)
            return (
              <div key={key} className={zahl ? "num" : undefined}>
                {label}
              </div>
            );
          return (
            <SortierKopf key={key} sort={sort} suche={suche} zahl={zahl}>
              {label}
            </SortierKopf>
          );
        })}
        <div />
      </div>
      {articles.map((a) => (
        <div key={a.id} className="table-row artikel-zeile">
          <input
            type="checkbox"
            className="row-check"
            aria-label={`${a.description} auswählen`}
            checked={gewaehlt.has(a.id)}
            disabled={busy}
            onChange={() => umschalten(a.id)}
          />
          <Bezeichnung article={a} />
          {gezeigt.map(([key, label]) => {
            const inhalt = zelle(a, key);
            return (
              <div key={key} data-label={label} className={`artikel-wert${ZAHL.includes(key) ? " num" : " small muted"}${inhalt === null ? " leer" : ""}`}>
                {inhalt}
              </div>
            );
          })}
          <div className="actions artikel-aktionen">
            {!a.archivedAt && (
              <button type="button" className="btn btn-sm" onClick={() => onEdit(a)} aria-label={`${a.description} bearbeiten`}>
                Bearbeiten
              </button>
            )}
            <MoreActionsMenu
              ghost
              label={`Weitere Aktionen zu ${a.description}`}
              items={[
                { key: "kopieren", label: "Kopieren", onSelect: () => onCopy(a) },
                { key: "archiv", label: a.archivedAt ? "Wiederherstellen" : "Archivieren", disabled: busy, onSelect: () => onArchive([a], !a.archivedAt) },
                { key: "loeschen", label: "Löschen", danger: true, trenner: true, disabled: busy, onSelect: () => onDelete([a]) },
              ]}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function Bezeichnung({ article: a }: { article: Artikel }) {
  return (
    <div className="artikel-name">
      <div style={{ fontWeight: 500 }}>{a.description}</div>
      {a.detail && (
        <div className="small" style={{ whiteSpace: "pre-wrap" }}>
          <FormattedText text={a.detail} />
        </div>
      )}
      {(a.number || a.note) && (
        <div className="small muted">
          {a.number && <span className="mono">{a.number}</span>}
          {a.number && a.note ? " · " : ""}
          {a.note}
        </div>
      )}
    </div>
  );
}
