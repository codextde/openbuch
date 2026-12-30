import { formatEuro, SONDERBETRIEB_UNTERARTEN, VERGUETUNG_UNTERARTEN } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { Steuern } from "./Steuertabelle.tsx";
import { VerguetungDialog } from "./VerguetungDialog.tsx";

/** Gehalt, Zinsen und Miete, die die Gesellschaft ihren Gesellschaftern zahlt (§ 15 Abs. 1 Satz 1 Nr. 2 EStG) */
export function VerguetungenKarte({ steuern, tag, offen, onDone }: { steuern: Steuern; tag: string; offen: boolean; onDone: () => Promise<unknown> }) {
  const [dialog, setDialog] = useState(false);
  const { verguetungen, rows, year, bilanz } = steuern;
  const namen = new Map(rows.map((r) => [r.number, r.name]));
  const gruppen = VERGUETUNG_UNTERARTEN.flatMap((art) =>
    [...new Set(verguetungen.filter((v) => v.subkind === art).map((v) => v.partnerNumber))].map((number) => ({
      art,
      number,
      betrag: verguetungen.filter((v) => v.subkind === art && v.partnerNumber === number).reduce((s, v) => s + v.amount, 0),
    })),
  );
  const ohne = gruppen.some((g) => g.number === null);
  return (
    <section className="card stack" aria-labelledby="verguetungen-heading">
      <h2 id="verguetungen-heading" style={{ margin: 0 }}>
        Vergütungen an Gesellschafter
      </h2>
      <p style={{ margin: 0 }}>
        Gehalt, Darlehenszinsen oder Miete, die die Gesellschaft einem Gesellschafter zahlt, mindern ihren Gewinn. Steuerlich gehören sie zu seinen Einkünften
        aus dem Betrieb.
      </p>
      {gruppen.length > 0 && (
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Gesellschafter</th>
              <th scope="col">Wofür</th>
              <th scope="col" className="num">
                Betrag {year}
              </th>
            </tr>
          </thead>
          <tbody>
            {gruppen.map((g) => (
              <tr key={`${g.art}-${g.number}`}>
                <th scope="row">{g.number === null ? "Ohne Gesellschafter gebucht" : namen.get(g.number)}</th>
                <td>{SONDERBETRIEB_UNTERARTEN[g.art]}</td>
                <td className="num">{formatEuro(g.betrag)}</td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      {ohne && (
        <p style={{ margin: 0 }}>
          Vergütungen ohne Gesellschafter fehlen in der Feststellung. Ordne sie in der{" "}
          <Link to="/jahreserklaerung/$jahr" params={{ jahr: String(year) }} hash="feststellung">
            Jahreserklärung {year}
          </Link>{" "}
          zu.
        </p>
      )}
      <div className="actions">
        <Link className="btn" to="/jahreserklaerung/$jahr" params={{ jahr: String(year) }} hash="feststellung">
          {bilanz ? "Eigene Ausgaben eintragen" : "Sonderbetrieb eintragen"}
        </Link>
        {bilanz && offen && (
          <button type="button" className="btn btn-primary" onClick={() => setDialog(true)}>
            Vergütung buchen
          </button>
        )}
      </div>
      {dialog && <VerguetungDialog steuern={steuern} tag={tag} onClose={() => setDialog(false)} onDone={onDone} />}
    </section>
  );
}
