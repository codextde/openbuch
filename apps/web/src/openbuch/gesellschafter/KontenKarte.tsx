import { type Cents, EIGENKAPITAL_STELLEN, formatEuro, GESELLSCHAFTER_ROLLEN, KAPITAL_STELLEN, stellenName } from "@haben/core";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { getKapitalkonten } from "../../server/functions/gesellschafter-kapital.ts";

export type KapitalDaten = NonNullable<Awaited<ReturnType<typeof getKapitalkonten>>["kapital"]>;
export type KapitalZeile = KapitalDaten["rows"][number];
type Stelle = keyof KapitalZeile["konten"];

const SPALTEN = [
  ["anfang", "Anfang"],
  ["einlagen", "Einlagen"],
  ["entnahmen", "Entnahmen"],
  ["ergebnis", "Ergebnis"],
  ["umbuchungen", "Umbuchung"],
  ["ende", "Ende"],
] as const;

const Betrag = ({ cent }: { cent: Cents }) => (
  <td className={`num${cent < 0 ? " betrag-negativ" : ""}`}>{cent === 0 ? <span className="muted">–</span> : formatEuro(cent)}</td>
);

/** Kontenentwicklung eines Gesellschafters: Eigenkapital zuerst, darunter was ihm die Gesellschaft schuldet oder er ihr */
export function KontenKarte({ zeile, zeigeRolle, children }: { zeile: KapitalZeile; zeigeRolle: boolean; children?: React.ReactNode }) {
  const { gesellschafter: g, konten } = zeile;
  const da = KAPITAL_STELLEN.filter((s) => konten[s]);
  const summe = (feld: (typeof SPALTEN)[number][0]) => EIGENKAPITAL_STELLEN.reduce((s, stelle) => s + (konten[stelle]?.[feld] ?? 0), 0);
  const eigen = da.filter((s) => EIGENKAPITAL_STELLEN.includes(s));
  const weitere = da.filter((s) => !EIGENKAPITAL_STELLEN.includes(s));
  const id = `kapital-${g.number}`;
  const reihe = (s: Stelle) => (
    <tr key={s}>
      <th scope="row">{stellenName(s, g.role)}</th>
      {SPALTEN.map(([feld]) => (
        <Betrag key={feld} cent={konten[s]?.[feld] ?? 0} />
      ))}
    </tr>
  );
  return (
    <section className="card stack" aria-labelledby={id}>
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <div>
          <h2 id={id} style={{ margin: 0 }}>
            {g.name}
          </h2>
          <div className="small muted">
            Nr. {g.number}
            {zeigeRolle && ` · ${GESELLSCHAFTER_ROLLEN[g.role]}`}
            {zeile.vereinbart > 0 && ` · vereinbarte Einlage ${formatEuro(zeile.vereinbart)}`}
          </div>
        </div>
        {children && <div className="actions">{children}</div>}
      </div>
      {da.length === 0 ? (
        <p className="muted" style={{ margin: 0 }}>
          Noch keine Buchungen auf Kapitalkonten.
        </p>
      ) : (
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Konto</th>
              {SPALTEN.map(([feld, label]) => (
                <th key={feld} scope="col" className="num">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {eigen.map(reihe)}
            {eigen.length > 1 && (
              <tr className="subtotal-row">
                <th scope="row">Eigenkapital</th>
                {SPALTEN.map(([feld]) => (
                  <Betrag key={feld} cent={summe(feld)} />
                ))}
              </tr>
            )}
            {weitere.map(reihe)}
          </tbody>
        </ScrollTable>
      )}
    </section>
  );
}
