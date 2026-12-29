import { DUNNING_LEVELS, formatEuro } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { ersteRichtung, type OffenePostenSuche, type PostenGruppe, type PostenSpalte, zahlungsartText } from "../../lib/offene-posten-auswahl.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { DueStatus } from "../../routes/_app/-auswertungen-offen.tsx";
import type { OffenerPosten } from "../../server/modules/auswertungen/index.ts";
import { Icon } from "../Icon.tsx";
import { ScrollBox } from "../ScrollTable.tsx";
import { Status } from "../Status.tsx";

/** Bis zu so vielen Posten stehen alle Gruppen offen da, darüber nur die Summen je Geschäftspartner */
const ALLE_OFFEN_BIS = 30;
/** Gruppen je Schritt von „Weitere anzeigen“ */
const SCHRITT = 50;

interface TabelleProps {
  gruppen: PostenGruppe[];
  suche: OffenePostenSuche;
  /** Rolle des Benutzers: Kontakt, Übersicht und Mahnung sieht nur, wer die Seiten öffnen kann */
  rolle: string;
  /** Ein vergangener Stichtag ist zum Nachlesen, Aktionen gelten für heute */
  vergangen: boolean;
}

function SortierKopf({ spalte, suche, children }: { spalte: PostenSpalte; suche: OffenePostenSuche; children: string }) {
  const { sort = "name", dir = ersteRichtung(sort) } = suche;
  const aktiv = sort === spalte;
  const naechste = !aktiv ? ersteRichtung(spalte) : dir === "auf" ? "ab" : "auf";
  const zahl = spalte === "offen";
  return (
    <th scope="col" className={zahl ? "num" : undefined} aria-sort={aktiv ? (dir === "auf" ? "ascending" : "descending") : undefined}>
      <Link
        from="/auswertungen/offene-posten"
        to="/auswertungen/offene-posten"
        search={(prev) => ({ ...prev, sort: spalte, dir: naechste })}
        resetScroll={false}
        className={`sort-head${zahl ? " num" : ""}${aktiv ? " aktiv" : ""}`}
      >
        {children}
        {aktiv && <span aria-hidden="true">{dir === "auf" ? "\u2191" : "\u2193"}</span>}
        <span className="visually-hidden">{` ${naechste === "ab" ? "absteigend" : "aufsteigend"} sortieren`}</span>
      </Link>
    </th>
  );
}

export function PostenTabelle(props: TabelleProps) {
  const { gruppen, suche } = props;
  const kunden = (suche.art ?? "kunden") === "kunden";
  const anzahl = gruppen.reduce((s, g) => s + g.posten.length, 0);
  // Nur Abweichungen vom Anfang merken, damit neue Treffer einer Suche denselben Anfang haben
  const [umgeschaltet, setUmgeschaltet] = useState<ReadonlySet<string>>(new Set());
  const [gezeigt, setGezeigt] = useState(SCHRITT);
  const amAnfang = anzahl <= ALLE_OFFEN_BIS;
  const offen = (key: string) => amAnfang !== umgeschaltet.has(key);
  const alleOffen = gruppen.every((g) => offen(g.key));
  const umschalten = (key: string) =>
    setUmgeschaltet((bisher) => {
      const neu = new Set(bisher);
      if (!neu.delete(key)) neu.add(key);
      return neu;
    });
  return (
    <section className="card" aria-labelledby="posten-tabelle">
      <div className="chart-head">
        <h2 id="posten-tabelle">{kunden ? "Rechnungen je Kunde" : "Belege je Lieferant"}</h2>
        <button
          type="button"
          className="btn btn-ghost btn-sm"
          onClick={() => setUmgeschaltet(alleOffen === amAnfang ? new Set(gruppen.map((g) => g.key)) : new Set())}
        >
          {alleOffen ? "Alle zuklappen" : "Alle aufklappen"}
        </button>
      </div>
      <ScrollBox label="Offene Posten je Geschäftspartner">
        <table className="report-table posten-tabelle" aria-labelledby="posten-tabelle">
          <thead>
            <tr>
              <SortierKopf spalte="name" suche={suche}>
                {kunden ? "Kunde" : "Lieferant"}
              </SortierKopf>
              <th scope="col">Datum</th>
              <SortierKopf spalte="faellig" suche={suche}>
                Fällig
              </SortierKopf>
              <th scope="col" className="num">
                Betrag
              </th>
              <th scope="col" className="num">
                Gezahlt
              </th>
              <SortierKopf spalte="offen" suche={suche}>
                Offen
              </SortierKopf>
              <th scope="col">Stand</th>
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            </tr>
          </thead>
          {gruppen.slice(0, gezeigt).map((g) => (
            <Gruppe key={g.key} gruppe={g} kunden={kunden} offen={offen(g.key)} onUmschalten={() => umschalten(g.key)} {...props} />
          ))}
        </table>
      </ScrollBox>
      {gruppen.length > gezeigt && (
        <div className="actions">
          <button type="button" className="btn" onClick={() => setGezeigt(gezeigt + SCHRITT)}>
            Weitere {Math.min(SCHRITT, gruppen.length - gezeigt)} anzeigen
          </button>
          <span className="small muted">
            {gezeigt} von {gruppen.length} {kunden ? "Kunden" : "Lieferanten"}
          </span>
        </div>
      )}
    </section>
  );
}

function Gruppe({
  gruppe: g,
  kunden,
  offen,
  onUmschalten,
  suche,
  rolle,
  vergangen,
}: TabelleProps & { gruppe: PostenGruppe; kunden: boolean; offen: boolean; onUmschalten: () => void }) {
  const summe = (wert: (p: OffenerPosten) => number) => formatEuro(g.posten.reduce((s, p) => s + wert(p), 0));
  return (
    <tbody>
      <tr className="posten-gruppe">
        <th scope="rowgroup" colSpan={3}>
          <button type="button" className="posten-schalter" aria-expanded={offen} onClick={onUmschalten}>
            <Icon name={offen ? "chevron-down" : "chevron-right"} size={16} />
            <span>
              {g.name || "Ohne Namen"} <span className="small muted">{[g.nummer, `${g.posten.length} Posten`].filter(Boolean).join(" · ")}</span>
            </span>
          </button>
        </th>
        <td className="num">{summe((p) => p.gross)}</td>
        <td className="num">{summe((p) => p.gezahlt)}</td>
        <td className="num">{formatEuro(g.offen)}</td>
        <td className="small">{g.ueberfaellig > 0 && `${formatEuro(g.ueberfaellig)} überfällig`}</td>
        <td className="posten-aktion">
          {kunden && !vergangen && g.contactId && siehtSeite(rolle, `/kontakte/${g.contactId}/offene-rechnungen`) && (
            <Link to="/kontakte/$id/offene-rechnungen" params={{ id: g.contactId }} aria-label={`Übersicht für ${g.name}`}>
              Übersicht
            </Link>
          )}
        </td>
      </tr>
      {offen && g.posten.map((p) => <PostenZeilen key={`${p.id}-${p.rate?.nr ?? 0}`} posten={p} {...{ kunden, suche, rolle, vergangen }} />)}
    </tbody>
  );
}

function PostenZeilen({ posten: p, kunden, suche, rolle, vergangen }: Omit<TabelleProps, "gruppen"> & { posten: OffenerPosten; kunden: boolean }) {
  return (
    <>
      <tr>
        <th scope="row" className="posten-nummer">
          <Link to={kunden ? "/rechnungen/$id" : "/belege/$id"} params={{ id: p.id }} className="mono small">
            {p.number || "ohne Nummer"}
          </Link>
          {p.rate && (
            <span className="small muted">
              {" "}
              Rate {p.rate.nr} von {p.rate.von}
            </span>
          )}
        </th>
        <td>{formatDate(p.date)}</td>
        <td>{formatDate(p.dueDate)}</td>
        <td className="num">{formatEuro(p.gross)}</td>
        <td className="num">
          {formatEuro(p.gezahlt)}
          {p.letzteZahlung && !suche.zahlungen && <div className="small muted">zuletzt {formatDate(p.letzteZahlung)}</div>}
        </td>
        <td className="num">{formatEuro(p.open)}</td>
        <td>
          {p.open < 0 ? (
            <Status>{kunden ? "Guthaben" : "Gutschrift"}</Status>
          ) : p.balanceKind === "unbilled" ? (
            <Status tone="info">Ersatzrechnung offen</Status>
          ) : (
            <DueStatus days={p.daysOverdue} />
          )}
          {p.mahnstufe && <div className="small muted">{DUNNING_LEVELS[p.mahnstufe].label}</div>}
        </td>
        <td className="posten-aktion">
          {kunden && !vergangen && p.open > 0 && p.daysOverdue > 0 && siehtSeite(rolle, `/rechnungen/mahnwesen/${p.id}`) && (
            <Link to="/rechnungen/mahnwesen/$id" params={{ id: p.id }} aria-label={`${p.number} mahnen`}>
              Mahnen
            </Link>
          )}
        </td>
      </tr>
      {suche.zahlungen &&
        p.zahlungen.map((z) => (
          <tr key={z.id} className="posten-zahlung small muted">
            <th scope="row" colSpan={2}>
              {[zahlungsartText(z), z.text].filter(Boolean).join(" · ")}
            </th>
            <td>{formatDate(z.datum)}</td>
            <td />
            <td className="num">{formatEuro(z.betrag)}</td>
            <td colSpan={3} />
          </tr>
        ))}
    </>
  );
}
