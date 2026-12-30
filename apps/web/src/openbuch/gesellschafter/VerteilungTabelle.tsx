import { type Cents, formatEuro, type GesellschafterRolle, KAPITALKONTEN, VERWENDUNG, type Verwendungsart } from "@haben/core";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import type { getVerteilung } from "../../server/functions/gesellschafter-kapital.ts";

export type VerteilungDaten = NonNullable<Awaited<ReturnType<typeof getVerteilung>>["verteilung"]>;
type Zeile = VerteilungDaten["rows"][number];

const ARTEN = ["verzinsung", "taetigkeit", "haftung", "sonstig", "rest"] as const satisfies readonly Verwendungsart[];
const KOPF: Record<Verwendungsart, string> = { ...Object.fromEntries(ARTEN.map((a) => [a, VERWENDUNG[a].label])), rest: "Nach Anteil" } as Record<
  Verwendungsart,
  string
>;

const zieleText = (ziele: Zeile["ziele"], rolle: GesellschafterRolle): string =>
  (Object.entries(ziele) as [keyof typeof KAPITALKONTEN, Cents][])
    .map(([konto, betrag]) => (Object.keys(ziele).length > 1 ? `${KAPITALKONTEN[konto][rolle]} ${formatEuro(betrag)}` : KAPITALKONTEN[konto][rolle]))
    .join(", ") || "–";

/** Ergebnis je Gesellschafter: was der Vertrag vorweg gibt, der Rest nach Anteil und das Konto, auf das es geht */
export function VerteilungTabelle({ daten }: { daten: VerteilungDaten }) {
  const spalten = ARTEN.filter((art) => art === "rest" || daten.rows.some((r) => r.anteil.arten[art]));
  const summe = (betrag: (r: Zeile) => Cents) => formatEuro(daten.rows.reduce((s, r) => s + betrag(r), 0));
  return (
    <ScrollTable className="report-table">
      <thead>
        <tr>
          <th scope="col">Gesellschafter</th>
          <th scope="col" className="num">
            Anteil
          </th>
          {spalten.map((art) => (
            <th key={art} scope="col" className="num">
              {KOPF[art]}
            </th>
          ))}
          <th scope="col" className="num">
            Ergebnis
          </th>
          {daten.bilanz && <th scope="col">Konto</th>}
        </tr>
      </thead>
      <tbody>
        {daten.rows.map((r) => (
          <tr key={r.number}>
            <th scope="row">{r.name}</th>
            <td className="num">{daten.gewichtSumme > 0 ? anteilText(r.gewicht, daten.gewichtSumme) : "–"}</td>
            {spalten.map((art) => (
              <td key={art} className="num">
                {r.anteil.arten[art] ? formatEuro(r.anteil.arten[art]) : <span className="muted">–</span>}
              </td>
            ))}
            <td className="num">
              <strong>{formatEuro(r.anteil.gesamt)}</strong>
            </td>
            {daten.bilanz && <td className="small">{zieleText(r.ziele, r.rolle)}</td>}
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row">Summe</th>
          <td />
          {spalten.map((art) => (
            <td key={art} className="num">
              {summe((r) => r.anteil.arten[art] ?? 0)}
            </td>
          ))}
          <td className="num">{summe((r) => r.anteil.gesamt)}</td>
          {daten.bilanz && <td />}
        </tr>
      </tfoot>
    </ScrollTable>
  );
}

const prozent = new Intl.NumberFormat("de-DE", { maximumFractionDigits: 2 });
export const anteilText = (gewicht: number, summe: number): string => `${prozent.format((gewicht * 100) / summe)}\u00a0%`;
