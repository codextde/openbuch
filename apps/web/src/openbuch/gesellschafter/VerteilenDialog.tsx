import { type Cents, formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { verteileKapitalFn } from "../../server/functions/gesellschafter-kapital.ts";
import { type KapitalZeile, stellenName } from "./KontenKarte.tsx";

const STELLEN = ["fest", "variabel", "darlehen"] as const;
type Schluessel = `${number}:${(typeof STELLEN)[number]}`;

/** Gemeinsames Anfangskapital auf die Personen aufteilen; die Summe muss auf den Cent stimmen */
export function VerteilenDialog({
  year,
  rows,
  offen,
  onClose,
  onDone,
}: {
  year: number;
  rows: readonly KapitalZeile[];
  offen: readonly { account: string; name: string; betrag: Cents }[];
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const verteilen = useServerFn(verteileKapitalFn);
  const { busy, notice, run } = useAction();
  const summe = offen.reduce((s, o) => s + o.betrag, 0);
  const [werte, setWerte] = useState<Partial<Record<Schluessel, string>>>({});
  const cent = (key: Schluessel) => ((werte[key] ?? "").trim() === "" ? 0 : parseEuro(werte[key] ?? ""));
  const keys = rows.flatMap((r) => STELLEN.map((s): Schluessel => `${r.gesellschafter.number}:${s}`));
  const ungueltig = keys.some((k) => cent(k) === null);
  const verteilt = keys.reduce((s, k) => s + (cent(k) ?? 0), 0);
  const rest = summe - verteilt;
  const { form, error, check } = useSubmitCheck({
    summe: ungueltig
      ? "Beträge wie 10.000,00 eintragen."
      : rest === 0
        ? null
        : `Es ${rest > 0 ? "fehlen" : "sind zu viel"} noch ${formatEuro(Math.abs(rest))}.`,
  });
  const titel = "Anfangskapital verteilen";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const zeilen = rows
        .flatMap((r) =>
          STELLEN.map((stelle) => ({ partnerNumber: r.gesellschafter.number, stelle, amount: cent(`${r.gesellschafter.number}:${stelle}`) ?? 0 })),
        )
        .filter((z) => z.amount !== 0);
      await verteilen({ data: { year, zeilen } });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <p>
          Zu verteilen sind <strong className="amount">{formatEuro(summe)}</strong>:{" "}
          {offen.map((o) => `${o.account} ${o.name} ${formatEuro(o.betrag)}`).join(", ")}. Ein überzogenes Konto trägst du mit Minus ein.
        </p>
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Gesellschafter</th>
              {STELLEN.map((s) => (
                <th key={s} scope="col" className="num">
                  {s === "darlehen" ? "Darlehen oder Verrechnung" : s === "fest" ? "Festes Kapital" : "Variables Kapital"}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.gesellschafter.number}>
                <th scope="row">{r.gesellschafter.name}</th>
                {STELLEN.map((s) => {
                  const key: Schluessel = `${r.gesellschafter.number}:${s}`;
                  return (
                    <td key={s} className="num">
                      <input
                        className="num"
                        inputMode="decimal"
                        aria-label={`${stellenName(s, r.gesellschafter.role)} von ${r.gesellschafter.name}`}
                        aria-invalid={cent(key) === null || undefined}
                        value={werte[key] ?? ""}
                        onChange={(e) => setWerte((w) => ({ ...w, [key]: e.target.value }))}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </ScrollTable>
        <p className="small muted" role="status">
          {error("summe") ?? (rest === 0 ? "Alles verteilt." : `Noch zu verteilen: ${formatEuro(rest)}`)}
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Verteilen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
