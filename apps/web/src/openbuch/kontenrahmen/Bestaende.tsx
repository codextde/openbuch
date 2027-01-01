import { formatEuro } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import type { getKontenrahmenVorschau } from "../../server/functions/kontenplan.ts";

type Vorschau = Awaited<ReturnType<typeof getKontenrahmenVorschau>>;

/** Bestände einer Bilanz vor dem Wechsel: Jedes Konto läuft im neuen Rahmen auf genau einem weiter; wo es keins gleicher Bedeutung gibt, wählst du es */
export function Bestaende({
  vorschau: { bestaende: zeilen, von, nach },
  bestaende,
  setBestaende,
}: {
  vorschau: Vorschau;
  bestaende: Record<string, string>;
  setBestaende: (bestaende: Record<string, string>) => void;
}) {
  if (zeilen.length === 0) return null;
  const soll = zeilen.reduce((summe, b) => summe + Math.max(b.saldo, 0), 0);
  const haben = zeilen.reduce((summe, b) => summe + Math.max(-b.saldo, 0), 0);
  return (
    <section className="card stack" aria-label="Bestände der Bilanz">
      <h2 style={{ margin: 0 }}>Bestände der Bilanz</h2>
      <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
        Damit beginnt das neue Jahr im {nach}. Gebucht wird dafür nichts, und die Summen bleiben gleich.
      </p>
      <table className="report-table stack-table">
        <thead>
          <tr>
            <th scope="col">{von}</th>
            <th scope="col">Bezeichnung</th>
            <th scope="col">{nach}</th>
            <th scope="col" className="num">
              Soll
            </th>
            <th scope="col" className="num">
              Haben
            </th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((b) => (
            <tr key={b.konto}>
              <td className="mono" data-label={von}>
                {b.konto}
              </td>
              <td data-label="Bezeichnung">{b.name}</td>
              <td data-label={nach}>
                {b.neu === null ? (
                  <Field label={`Konto für ${b.konto} ${b.name} im ${nach}`} hideLabel style={{ width: 96 }}>
                    {(control) => (
                      <input
                        {...control}
                        className="mono"
                        inputMode="numeric"
                        maxLength={4}
                        required
                        value={bestaende[b.konto] ?? ""}
                        onChange={(e) => setBestaende({ ...bestaende, [b.konto]: e.target.value.replace(/\D/g, "") })}
                      />
                    )}
                  </Field>
                ) : (
                  <span className="mono" title={b.neuName || undefined}>
                    {b.neu}
                  </span>
                )}
              </td>
              <td className="num" data-label="Soll">
                {b.saldo > 0 && formatEuro(b.saldo)}
              </td>
              <td className="num" data-label="Haben">
                {b.saldo < 0 && formatEuro(-b.saldo)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row" colSpan={3}>
              Summe
            </th>
            <td className="num" data-label="Soll">
              {formatEuro(soll)}
            </td>
            <td className="num" data-label="Haben">
              {formatEuro(haben)}
            </td>
          </tr>
        </tfoot>
      </table>
    </section>
  );
}
