import { Link, useNavigate } from "@tanstack/react-router";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { FilterLeiste, FilterSuche, zaehlerText } from "../../components/ListenFilter.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { ARTIKEL_SORTIERUNG, ARTIKEL_SPALTEN, type ArtikelSpalte, type ArtikelSuche, ersteRichtung } from "../../lib/artikel-liste.ts";
import type { Artikel } from "./ArtikelListe.tsx";
import { anzahlArtikel, type ArtikelAktionen } from "./use-artikel-aktionen.ts";

const SORTIERUNG_LABEL = { nummer: "Nach Nummer", bezeichnung: "Nach Bezeichnung", preis: "Nach Preis", geaendert: "Zuletzt geändert" } as const;

interface FilterProps {
  gezeigt: number;
  gesamt: number;
  search: ArtikelSuche & { bearbeiten?: string | undefined };
  query: string;
  onQuery: (query: string) => void;
  spalten: readonly ArtikelSpalte[];
  onSpalte: (spalte: ArtikelSpalte) => void;
}

/** Suche, Archiv, Art und „Ansicht“ mit Reihenfolge und Spalten: So geht das Sortieren auch am Handy, wo der Tabellenkopf fehlt */
export function ArtikelFilter({ gezeigt, gesamt, search, query, onQuery, spalten, onSpalte }: FilterProps) {
  const navigate = useNavigate({ from: "/artikel/" });
  const { archiv = false, art, sort: sortiert = "nummer" } = search;
  const ansicht: ActionMenuItem[] = [
    ...ARTIKEL_SORTIERUNG.map((sort) => ({
      key: `sort-${sort}`,
      label: SORTIERUNG_LABEL[sort],
      radio: true,
      checked: sortiert === sort,
      onSelect: () => void navigate({ search: (prev) => ({ ...prev, sort, dir: ersteRichtung(sort) }), resetScroll: false }),
    })),
    ...ARTIKEL_SPALTEN.map(([key, label], i) => ({
      key,
      label: `Spalte ${label}`,
      trenner: i === 0,
      checked: spalten.includes(key),
      onSelect: () => onSpalte(key),
    })),
  ];
  return (
    <FilterLeiste
      label="Artikel filtern"
      zaehler={zaehlerText(gezeigt, gesamt, ["Artikel", "Artikel", "Artikeln"])}
      aktion={<MoreActionsMenu text="Ansicht" items={ansicht} />}
    >
      <FilterSuche label="Artikel durchsuchen" placeholder="Suchen: Bezeichnung, Nummer, GTIN oder Text" value={query} onChange={onQuery} />
      <nav className="chip-row" aria-label="Archivstatus">
        {[false, true].map((ziel) => (
          <Link
            key={String(ziel)}
            to="/artikel"
            search={{ ...search, archiv: ziel || undefined, suche: query || undefined }}
            activeOptions={{ explicitUndefined: true }}
            className={ziel === archiv ? "chip active" : "chip"}
            aria-current={ziel === archiv ? "page" : undefined}
          >
            {ziel ? "Archiviert" : "Aktiv"}
          </Link>
        ))}
      </nav>
      <Field label="Art" hideLabel>
        {(control) => (
          <select
            {...control}
            value={art ?? ""}
            onChange={(event) =>
              void navigate({
                search: (prev) => ({ ...prev, art: (event.target.value || undefined) as ArtikelSuche["art"] }),
                replace: true,
                resetScroll: false,
              })
            }
          >
            <option value="">Alle Arten</option>
            <option value="produkt">Produkte</option>
            <option value="dienstleistung">Dienstleistungen</option>
          </select>
        )}
      </Field>
    </FilterLeiste>
  );
}

/** Leere Liste: warum, und wie man wieder etwas sieht */
export function KeineArtikel(props: { gefiltert: boolean; archiviert: boolean; bearbeiten: string | undefined; onReset: () => void }) {
  const { gefiltert, archiviert, bearbeiten, onReset } = props;
  if (!gefiltert && !archiviert) {
    return (
      <p className="muted" style={{ margin: 0 }}>
        Hier stehen deine Artikel; neue entstehen auch beim Speichern einer Position im Rechnungseditor.
      </p>
    );
  }
  return (
    <p className="muted" style={{ margin: 0 }}>
      {gefiltert ? "Keine passenden Artikel." : "Keine archivierten Artikel."}{" "}
      <Link
        to="/artikel"
        search={{ bearbeiten }}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) onReset();
        }}
      >
        Filter zurücksetzen
      </Link>
    </p>
  );
}

export function AuswahlLeiste({ auswahl, archiviert, aktionen }: { auswahl: Artikel[]; archiviert: boolean; aktionen: ArtikelAktionen }) {
  return (
    <section className="card artikel-auswahl" aria-label="Ausgewählte Artikel">
      <p className="small" role="status">
        {anzahlArtikel(auswahl.length)} ausgewählt
      </p>
      <div className="actions">
        <button type="button" className="btn btn-sm" disabled={aktionen.busy} onClick={() => void aktionen.archivieren(auswahl, !archiviert)}>
          {archiviert ? "Wiederherstellen" : "Archivieren"}
        </button>
        <button type="button" className="btn btn-sm btn-danger" disabled={aktionen.busy} onClick={() => aktionen.setZuLoeschen(auswahl)}>
          Löschen
        </button>
        <button type="button" className="btn btn-sm" onClick={() => aktionen.setGewaehlt(new Set())}>
          Auswahl aufheben
        </button>
      </div>
    </section>
  );
}

export function LoeschenDialog({ aktionen: { zuLoeschen, setZuLoeschen, loeschen } }: { aktionen: ArtikelAktionen }) {
  const [einziger, ...weitere] = zuLoeschen ?? [];
  return (
    <ConfirmDialog
      open={zuLoeschen !== null}
      title={einziger && weitere.length === 0 ? `Artikel „${einziger.description}“ löschen?` : `${anzahlArtikel(weitere.length + 1)} löschen?`}
      confirmLabel="Löschen"
      danger
      onConfirm={() => zuLoeschen && void loeschen(zuLoeschen)}
      onClose={() => setZuLoeschen(null)}
    >
      <p>Das geht nur, solange der Artikel auf keinem Beleg, in keiner Vorlage und an keinem Zeiteintrag steht. Bild und Kundenrabatte gehen mit.</p>
    </ConfirmDialog>
  );
}
