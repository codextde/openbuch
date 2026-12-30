import { type Cents, formatEuro, parseEuro, stellenName } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { verteileKapitalFn } from "../../server/functions/gesellschafter-kapital.ts";
import type { KapitalZeile } from "./KontenKarte.tsx";

const STELLEN = ["fest", "variabel", "darlehen"] as const;
/** Was vom Kapital abgeht; ohne Minus einzutragen */
const ABZUEGE = ["verlust", "ausstehend"] as const;
type Stelle = (typeof STELLEN)[number] | (typeof ABZUEGE)[number];
type Schluessel = `${number}:${Stelle}`;
const KOPF: Record<Stelle, string> = {
  fest: "Festes Kapital",
  variabel: "Variables Kapital",
  darlehen: "Darlehen oder Verrechnung",
  verlust: "Verluste",
  ausstehend: "Ausstehende Einlage",
};

/** Eingetragener Betrag als Guthaben; Verluste und ausstehende Einlagen gehen ab, mit oder ohne Minus. null: kein Betrag */
export function guthaben(stelle: Stelle, text: string): Cents | null {
  const betrag = text.trim() === "" ? 0 : parseEuro(text);
  return betrag && (ABZUEGE as readonly Stelle[]).includes(stelle) ? -Math.abs(betrag) : betrag;
}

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
  const [mitAbzuegen, setMitAbzuegen] = useState(offen.some((o) => o.betrag < 0));
  const stellen: readonly Stelle[] = mitAbzuegen ? [...STELLEN, ...ABZUEGE] : STELLEN;
  const cent = (number: number, stelle: Stelle) => guthaben(stelle, werte[`${number}:${stelle}`] ?? "");
  const zeilen = rows.flatMap((r) =>
    stellen.map((stelle) => ({ partnerNumber: r.gesellschafter.number, stelle, amount: cent(r.gesellschafter.number, stelle) })),
  );
  const ungueltig = zeilen.some((z) => z.amount === null);
  const verteilt = zeilen.reduce((s, z) => s + (z.amount ?? 0), 0);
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
      await verteilen({ data: { year, zeilen: zeilen.flatMap((z) => (z.amount ? [{ ...z, amount: z.amount }] : [])) } });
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
              {stellen.map((s) => (
                <th key={s} scope="col" className="num">
                  {KOPF[s]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.gesellschafter.number}>
                <th scope="row">{r.gesellschafter.name}</th>
                {stellen.map((s) => {
                  const key: Schluessel = `${r.gesellschafter.number}:${s}`;
                  return (
                    <td key={s} className="num">
                      <input
                        className="num"
                        inputMode="decimal"
                        aria-label={`${stellenName(s, r.gesellschafter.role)} von ${r.gesellschafter.name}`}
                        aria-invalid={cent(r.gesellschafter.number, s) === null || undefined}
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
        <label className="checkbox">
          <input type="checkbox" checked={mitAbzuegen} onChange={(e) => setMitAbzuegen(e.target.checked)} />
          Es gibt Verluste oder ausstehende Einlagen. Trag sie ohne Minus ein, sie gehen vom Kapital ab.
        </label>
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
