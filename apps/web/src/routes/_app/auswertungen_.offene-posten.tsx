import { AuswertungenReiter } from "../../openbuch/auswertungen/Reiter.tsx";
import { formatEuro } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FilterLeiste, FilterSuche, useTextInAdresse, zaehlerText } from "../../components/ListenFilter.tsx";
import { PostenTabelle } from "../../components/offene-posten/PostenTabelle.tsx";
import { formatDate } from "../../lib/format.ts";
import { ERSTES_DATUM } from "../../lib/jahre.ts";
import { menueGruppe } from "../../lib/menue-gruppe.ts";
import {
  offenePostenExportAdresse,
  type OffenePostenSuche,
  offenePostenSuche,
  POSTEN_FILTER,
  postenAlter,
  postenGruppen,
  standZuAdresse,
} from "../../lib/offene-posten-auswahl.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getOffenePosten } from "../../server/functions/offene-posten.ts";
import styles from "../../styles/auswertungen.css?url";
import eigene from "../../styles/offene-posten.css?url";

/*
 * Auswertungen › Offene Posten: Rechnungen je Kunde oder Belege je Lieferant mit Zahlungen, Alter und Mahnstufe, auch zu einem
 * vergangenen Stichtag. Auswahl, Filter und Sortierung stehen in der Adresse (lib/offene-posten-auswahl.ts, auch für den Export).
 */

export const Route = createFileRoute("/_app/auswertungen_/offene-posten")({
  validateSearch: offenePostenSuche,
  // Filter und Sortierung ändern nur die Anzeige: kein neuer Aufruf
  loaderDeps: ({ search: { art, stand } }) => ({ art: art ?? "kunden", stand }),
  loader: ({ deps }) => getOffenePosten({ data: deps }),
  head: () => ({
    meta: [{ title: tabTitel("Offene Posten") }],
    links: [styles, eigene].map((href) => ({ rel: "stylesheet", href })),
  }),
  component: OffenePostenPage,
});

const FILTER_NAME = { ueberfaellig: "Überfällig", offen: "Noch nicht fällig" } as const;

function OffenePostenPage() {
  const daten = Route.useLoaderData();
  const { user } = Route.useRouteContext();
  const suche = Route.useSearch();
  const navigate = Route.useNavigate();
  const neu = (s: Partial<OffenePostenSuche>) => void navigate({ search: (prev) => ({ ...prev, ...s }), resetScroll: false });
  const [text, setText] = useTextInAdresse(
    suche.suche,
    (wert) => void navigate({ search: (prev) => ({ ...prev, suche: wert }), replace: true, resetScroll: false }),
    "suche",
    100,
  );
  const { art, stand, heute, posten, anzahlungen } = daten;
  const auswahl = { ...suche, art, suche: text || undefined };
  const gruppen = postenGruppen(posten, auswahl);
  const gezeigt = gruppen.flatMap((g) => g.posten);
  const alter = postenAlter(gezeigt);
  const offen = alter.reduce((s, a) => s + a.betrag, 0);
  const worte = art === "kunden" ? (["Kunde", "Kunden", "Kunden"] as const) : (["Lieferant", "Lieferanten", "Lieferanten"] as const);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/auswertungen", user.role === "inhaber")}</div>
          <h1>Offene Posten</h1>
        </div>
        <div className="actions">
          <Field label="Stand am" hideLabel className="kopf-auswahl">
            {(control) => (
              <DatumFeld
                {...control}
                value={stand}
                min={ERSTES_DATUM}
                max={heute}
                onChange={(wert) => (wert === "" || wert <= heute) && neu({ stand: standZuAdresse(wert || undefined, heute) })}
              />
            )}
          </Field>
          {(["csv", "pdf"] as const).map((format) => (
            <a key={format} className="btn" href={offenePostenExportAdresse(format, auswahl)} download>
              {format.toUpperCase()}
            </a>
          ))}
        </div>
      </div>
      <AuswertungenReiter aktiv="offene-posten" />
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Stand am {formatDate(stand)}
        {stand < heute ? ": Zahlungen, Belege und Rechnungen danach zählen nicht." : ", brutto."}
      </p>
      <nav aria-label="Kunden oder Lieferanten" className="chip-row">
        {(["kunden", "lieferanten"] as const).map((a) => (
          <Link
            key={a}
            from="/auswertungen/offene-posten"
            to="/auswertungen/offene-posten"
            activeOptions={{ explicitUndefined: true }}
            search={(prev) => ({ ...prev, art: a === "kunden" ? undefined : a, suche: undefined })}
            className={art === a ? "chip active" : "chip"}
            aria-current={art === a ? "page" : undefined}
          >
            {a === "kunden" ? "Kunden" : "Lieferanten"}
          </Link>
        ))}
      </nav>
      <dl className="card posten-alter" aria-label="Offen nach Fälligkeit">
        <div>
          <dt>Offen</dt>
          <dd>{formatEuro(offen)}</dd>
          <dd className="small muted">{gezeigt.length} Posten</dd>
        </div>
        {alter.map((a, i) => (
          <div key={a.label} data-spaet={i > 0 && a.betrag !== 0 ? "" : undefined}>
            <dt>{i === 0 ? a.label : `${a.label} überfällig`}</dt>
            <dd>{formatEuro(a.betrag)}</dd>
            <dd className="small muted">{a.anzahl} Posten</dd>
          </div>
        ))}
      </dl>
      <FilterLeiste
        label="Offene Posten filtern"
        zaehler={zaehlerText(gruppen.length, new Set(posten.map((p) => p.contactId ?? `name:${p.party}`)).size, worte)}
      >
        <FilterSuche label="Offene Posten suchen" placeholder="Suchen: Name, Nummer" value={text} onChange={setText} maxLength={100} />
        <nav aria-label="Fälligkeit" className="chip-row">
          {([undefined, ...POSTEN_FILTER] as const).map((faelligkeit) => (
            <Link
              key={faelligkeit ?? "alle"}
              from="/auswertungen/offene-posten"
              to="/auswertungen/offene-posten"
              activeOptions={{ explicitUndefined: true }}
              search={(prev) => ({ ...prev, faelligkeit })}
              resetScroll={false}
              className={suche.faelligkeit === faelligkeit ? "chip active" : "chip"}
              aria-current={suche.faelligkeit === faelligkeit ? "page" : undefined}
            >
              {faelligkeit ? FILTER_NAME[faelligkeit] : "Alle"}
            </Link>
          ))}
        </nav>
        <div>
          <label className="checkbox">
            <input type="checkbox" checked={suche.zahlungen === "ja"} onChange={(e) => neu({ zahlungen: e.target.checked ? "ja" : undefined })} />
            Zahlungen einblenden
          </label>
        </div>
      </FilterLeiste>
      {gruppen.length > 0 ? (
        <PostenTabelle key={`${art}/${stand}`} gruppen={gruppen} suche={auswahl} rolle={user.role} vergangen={stand < heute} />
      ) : (
        <p className="muted">
          {posten.length > 0 ? "Kein Posten passt zu Suche und Filter." : art === "kunden" ? "Keine Rechnung ist offen." : "Kein gebuchter Beleg ist offen."}
        </p>
      )}
      {(anzahlungen.anforderungen !== 0 || anzahlungen.erstattungen !== 0) && (
        <p className="small muted" style={{ margin: 0 }}>
          Nicht enthalten:{" "}
          {[
            anzahlungen.anforderungen !== 0 && `angeforderte Anzahlungen über ${formatEuro(anzahlungen.anforderungen)}`,
            anzahlungen.erstattungen !== 0 && `Erstattungen aus Anzahlungen über ${formatEuro(anzahlungen.erstattungen)}`,
          ]
            .filter(Boolean)
            .join(" und ")}
          . Sie stehen unter <Link to="/auswertungen">Auswertungen</Link>.
        </p>
      )}
    </>
  );
}
