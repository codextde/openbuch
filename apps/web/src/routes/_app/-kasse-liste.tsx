import { bareinnahmeText, bargeldGrenzeHinweis, formatEuro } from "@haben/core";
import { getRouteApi } from "@tanstack/react-router";
import { useState } from "react";
import { formatDate } from "../../lib/format.ts";
import type { Notice } from "../../lib/use-action.ts";
import type { getCashBook } from "../../server/functions/cash.ts";
import { BelegDialog, KassenzeileDateien, KassenzeileMenue } from "./-kasse-beleg.tsx";
import { artDerZeile, gefilterteZeilen, OHNE_FILTER } from "./-kasse-filter.ts";
import { Filterleiste } from "./-kasse-filterleiste.tsx";
import { AendernDialog, StornoDialog, zeileAenderbar, zeileStornierbar } from "./-kasse-storno.tsx";
import { KassenzeileText } from "./-kasse-zeile.tsx";

type Data = Awaited<ReturnType<typeof getCashBook>>;
type Zeile = Data["entries"][number];

const appRoute = getRouteApi("/_app");

/** Die Zeilen des gewählten Zeitraums mit Suche, Storno, Belegen und Eigenbeleg */
export function KassenListe({ data, onNotice }: { data: Data; onNotice: (n: Notice) => void }) {
  const [filter, setFilter] = useState(OHNE_FILTER);
  const [storno, setStorno] = useState<Zeile | null>(null);
  const [aendern, setAendern] = useState<Zeile | null>(null);
  const [anhaengen, setAnhaengen] = useState<Zeile | null>(null);
  const zeilen = gefilterteZeilen(data.entries, filter, data.rechtsform);

  return (
    <section className="card" aria-label="Kassenbuch">
      {storno && <StornoDialog zeile={storno} data={data} onClose={() => setStorno(null)} onNotice={onNotice} />}
      {aendern && <AendernDialog zeile={aendern} data={data} onClose={() => setAendern(null)} onNotice={onNotice} />}
      {anhaengen && <BelegDialog zeile={anhaengen} onClose={() => setAnhaengen(null)} onNotice={onNotice} />}
      {data.entries.length > 0 && <Filterleiste zeilen={data.entries} gezeigt={zeilen} filter={filter} rechtsform={data.rechtsform} onChange={setFilter} />}
      {data.entries.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Keine Einträge im gewählten Zeitraum; Bareinnahmen und Barausgaben trägst du oben im Formular „Eintragen“ ein.
        </p>
      ) : (
        <div className="table">
          <div className="table-row head cash-cols">
            <div>Nr.</div>
            <div>Datum</div>
            <div>Text</div>
            <div className="num">Betrag</div>
            <div className="num">Bestand</div>
            <div />
          </div>
          {zeilen.map((e) => (
            <KassenZeile
              key={e.id}
              zeile={e}
              rechtsform={data.rechtsform}
              onStornieren={() => setStorno(e)}
              onAendern={() => setAendern(e)}
              onAnhaengen={() => setAnhaengen(e)}
            />
          ))}
        </div>
      )}
    </section>
  );
}

function KassenZeile({
  zeile: e,
  rechtsform,
  onStornieren,
  onAendern,
  onAnhaengen,
}: {
  zeile: Zeile;
  rechtsform: Data["rechtsform"];
  onStornieren: () => void;
  onAendern: () => void;
  onAnhaengen: () => void;
}) {
  const stornierbar = zeileStornierbar(e);
  const aenderbar = zeileAenderbar(e);
  const rolle = appRoute.useRouteContext().user.role;
  return (
    <div className={`table-row cash-cols${e.reversed || e.reversesId ? " kasse-storniert" : ""}`}>
      <div className="mono small muted">{e.number}</div>
      <div className="small muted">
        <span className="cash-nr">Nr. {e.number} · </span>
        {formatDate(e.date)}
      </div>
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <KassenzeileText zeile={e} rolle={rolle} />
        <span className="small muted" style={{ display: "block" }}>
          {artDerZeile(e, rechtsform)}
          {e.partnerName && ` · ${e.partnerNumber} ${e.partnerName}`}
          {e.invoiceNumber && ` ${e.invoiceNumber}`}
          {e.taxTreatment && e.taxRate !== null && ` · ${bareinnahmeText({ behandlung: e.taxTreatment, steuersatz: e.taxRate, oss: e.oss })}`}
          {e.recordedOn !== e.date && ` · erfasst am ${formatDate(e.recordedOn)}`}
          {e.reversed && " · storniert"}
        </span>
        <BargeldGrenze zeile={e} />
        <KassenzeileDateien files={e.files} />
      </div>
      <div className="num" style={{ fontWeight: 600, color: e.amount < 0 ? "var(--ink)" : "var(--accent-ink)" }}>
        {e.amount > 0 ? "+" : ""}
        {formatEuro(e.amount)}
      </div>
      <div className="num muted">{formatEuro(e.balance)}</div>
      <div style={{ justifySelf: "end", display: "flex", alignItems: "center", gap: 4 }}>
        {stornierbar && (
          <button type="button" className="btn btn-sm" onClick={onStornieren} aria-label={`Nr. ${e.number} stornieren`}>
            Stornieren
          </button>
        )}
        {(e.takesFiles || aenderbar) && <KassenzeileMenue zeile={e} onAnhaengen={e.takesFiles ? onAnhaengen : null} onAendern={aenderbar ? onAendern : null} />}
        {/* Platz des Menüs, damit die Knöpfe untereinander stehen */}
        {stornierbar && !e.takesFiles && !aenderbar && <span className="btn-icon" aria-hidden="true" />}
      </div>
    </div>
  );
}

/** Nur an einer einzelnen Zahlung; eine Tagessumme sagt nichts über die Höhe der Zahlungen darin */
function BargeldGrenze({ zeile }: { zeile: Zeile }) {
  const einzeln = (zeile.kind === "beleg" || zeile.kind === "rechnung") && !zeile.reversesId && !zeile.reversed;
  const hinweis = einzeln ? bargeldGrenzeHinweis(zeile.amount, zeile.date, zeile.kind === "beleg") : null;
  return hinweis && <span className="small kasse-grenze">{hinweis}</span>;
}
