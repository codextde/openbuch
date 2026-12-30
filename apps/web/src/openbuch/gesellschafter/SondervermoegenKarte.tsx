import { formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { deleteSondervermoegenFn, saveSondervermoegenFn } from "../../server/functions/gesellschafter-steuer.ts";
import type { Steuern } from "./Steuertabelle.tsx";

type Eintrag = Steuern["vermoegen"][number];
const ARTEN = { wirtschaftsgut: "Vermögen", schuld: "Schuld" } as const satisfies Record<Eintrag["kind"], string>;

/** Was Gesellschaftern selbst gehört und dem Betrieb dient, als Liste für die Sonderbilanz */
export function SondervermoegenKarte({ steuern, onDone }: { steuern: Steuern; onDone: () => Promise<unknown> }) {
  const [dialog, setDialog] = useState<Eintrag | "neu" | null>(null);
  const { vermoegen } = steuern;
  return (
    <section className="card stack" aria-labelledby="sondervermoegen-heading">
      <h2 id="sondervermoegen-heading" style={{ margin: 0 }}>
        Sonderbetriebsvermögen
      </h2>
      <p style={{ margin: 0 }}>
        Was einem Gesellschafter selbst gehört und dem Betrieb dient, etwa ein vermietetes Grundstück oder die Anteile an der Komplementär-GmbH. In die Bilanz
        der Gesellschaft gehört es nicht. Die Liste geht mit der Übergabe an die Steuerberatung.
      </p>
      {vermoegen.length > 0 && (
        <ScrollTable className="report-table">
          <thead>
            <tr>
              <th scope="col">Gesellschafter</th>
              <th scope="col">Was</th>
              <th scope="col">Art</th>
              <th scope="col">Zeitraum</th>
              <th scope="col" className="num">
                Wert
              </th>
              <th scope="col">
                <span className="visually-hidden">Aktionen</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {vermoegen.map((v) => (
              <tr key={v.id}>
                <th scope="row">{v.partner}</th>
                <td>
                  {v.name}
                  {v.note && <div className="small muted">{v.note}</div>}
                </td>
                <td>{ARTEN[v.kind]}</td>
                <td>{v.until ? `${formatDate(v.since)} bis ${formatDate(v.until)}` : `seit ${formatDate(v.since)}`}</td>
                <td className="num">{formatEuro(v.amount)}</td>
                <td className="num">
                  <button type="button" className="btn btn-sm" onClick={() => setDialog(v)} aria-label={`${v.name} bearbeiten`}>
                    Bearbeiten
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </ScrollTable>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={() => setDialog("neu")}>
          Eintragen
        </button>
      </div>
      {dialog && <EintragDialog steuern={steuern} eintrag={dialog === "neu" ? null : dialog} onClose={() => setDialog(null)} onDone={onDone} />}
    </section>
  );
}

function EintragDialog({
  steuern,
  eintrag,
  onClose,
  onDone,
}: {
  steuern: Steuern;
  eintrag: Eintrag | null;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveSondervermoegenFn);
  const loeschen = useServerFn(deleteSondervermoegenFn);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState({
    partner: String(eintrag?.partnerNumber ?? steuern.rows[0]?.number ?? ""),
    kind: eintrag?.kind ?? ("wirtschaftsgut" as Eintrag["kind"]),
    name: eintrag?.name ?? "",
    betrag: eintrag ? formatEuro(eintrag.amount).replace(/[^\d,.]/g, "") : "",
    note: eintrag?.note ?? "",
  });
  const [seit, setSeit] = useState(eintrag?.since ?? steuern.jahr.von);
  const [bis, setBis] = useState(eintrag?.until ?? "");
  const setze = (neu: Partial<typeof werte>) => setWerte((w) => ({ ...w, ...neu }));
  const cent = parseEuro(werte.betrag);
  const { form, error, check } = useSubmitCheck({
    name: werte.name.trim() ? null : "Trag ein, was es ist.",
    since: seit ? null : "Wähle den ersten Tag.",
    until: bis && seit && bis < seit ? "Das Ende liegt vor dem Beginn." : null,
    amount: cent !== null && cent >= 0 ? null : "Betrag wie 25.000,00 eintragen.",
  });
  const fertig = (gut: boolean) => gut && onClose();
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      const { partner, kind, name, note } = werte;
      await speichern({ data: { id: eintrag?.id ?? null, partnerNumber: Number(partner), kind, name, since: seit, until: bis || null, amount: cent!, note } });
      await onDone();
    }).then(fertig);
  }
  const entfernen = () =>
    void run(async () => {
      await loeschen({ data: eintrag!.id });
      await onDone();
    }).then(fertig);
  const titel = eintrag ? "Eintrag bearbeiten" : "Sonderbetriebsvermögen eintragen";
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <div className="form-row cols-2">
          <Field label="Gesellschafter">
            {(control) => (
              <select {...control} value={werte.partner} onChange={(e) => setze({ partner: e.target.value })}>
                {steuern.rows.map((r) => (
                  <option key={r.number} value={r.number}>
                    {r.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Art">
            {(control) => (
              <select {...control} value={werte.kind} onChange={(e) => setze({ kind: e.target.value as Eintrag["kind"] })}>
                <option value="wirtschaftsgut">Vermögen</option>
                <option value="schuld">Schuld, etwa ein Darlehen für die Einlage</option>
              </select>
            )}
          </Field>
        </div>
        <Field label="Was" error={error("name")}>
          {(control) => <input {...control} value={werte.name} maxLength={200} onChange={(e) => setze({ name: e.target.value })} />}
        </Field>
        <div className="form-row cols-2">
          <Field label="Seit" error={error("since")}>
            {(control) => <DatumFeld {...control} value={seit} onChange={setSeit} />}
          </Field>
          <Field label="Bis (optional)" error={error("until")}>
            {(control) => <DatumFeld {...control} value={bis} onChange={setBis} />}
          </Field>
        </div>
        <Field label="Wert (€)" hint={`Buchwert oder Restschuld am Ende von ${steuern.year}, wenn du ihn kennst; sonst die Kosten.`} error={error("amount")}>
          {(control) => <input {...control} className="num" inputMode="decimal" value={werte.betrag} onChange={(e) => setze({ betrag: e.target.value })} />}
        </Field>
        <Field label="Notiz (optional)">
          {(control) => <input {...control} value={werte.note} maxLength={500} onChange={(e) => setze({ note: e.target.value })} />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {eintrag && (
            <button type="button" className="btn btn-danger" onClick={entfernen} disabled={busy}>
              Löschen
            </button>
          )}
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
