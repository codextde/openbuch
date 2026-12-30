import { formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { deleteVereinbarteEinlageFn, saveVereinbarteEinlageFn } from "../../server/functions/gesellschafter.ts";
import type { Gesellschafter } from "./GesellschafterDialog.tsx";

const betrag = (text: string) => (text.trim() === "" ? 0 : parseEuro(text));

/** Vereinbarte Einlage und Haftsumme mit ihrem Verlauf; ändert nichts an den Buchungen */
export function EinlageDialog({
  gesellschafter: g,
  heute,
  onClose,
  onDone,
}: {
  gesellschafter: Gesellschafter;
  heute: string;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const speichern = useServerFn(saveVereinbarteEinlageFn);
  const loeschen = useServerFn(deleteVereinbarteEinlageFn);
  const { busy, notice, run } = useAction();
  const letzte = g.einlagen.at(-1);
  const kommanditist = g.role === "teilhafter";
  const [ab, setAb] = useState(letzte ? heute : (g.enteredOn ?? heute));
  const [einlage, setEinlage] = useState(letzte ? formatDecimal(letzte.agreed) : "");
  const [haftsumme, setHaftsumme] = useState(letzte?.liability != null ? formatDecimal(letzte.liability) : "");
  const pruefe = (text: string) => {
    const cent = betrag(text);
    return cent === null || cent < 0 ? "Betrag wie 10.000,00 eintragen." : null;
  };
  const fehler = { ab: ab ? null : "Wähle den Tag.", einlage: pruefe(einlage), haftsumme: kommanditist ? pruefe(haftsumme) : null };
  const { form, error, check } = useSubmitCheck(fehler);
  const titel = `Einlage von ${g.name}`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({
        data: { partnerNumber: g.number, validFrom: ab, agreed: betrag(einlage)!, liability: kommanditist ? betrag(haftsumme) : null },
      });
      await onDone();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <div className={`form-row ${kommanditist ? "cols-3" : "cols-2"}`}>
          <Field label="Gilt ab" error={error("ab")}>
            {(control) => <DatumFeld {...control} value={ab} onChange={setAb} />}
          </Field>
          <Field label="Vereinbarte Einlage (€)" error={error("einlage")} hint="Laut Gesellschaftsvertrag">
            {(control) => <input {...control} className="num" inputMode="decimal" value={einlage} onChange={(e) => setEinlage(e.target.value)} />}
          </Field>
          {kommanditist && (
            <Field label="Haftsumme (€)" error={error("haftsumme")} hint="Laut Handelsregister (§ 172 HGB)">
              {(control) => <input {...control} className="num" inputMode="decimal" value={haftsumme} onChange={(e) => setHaftsumme(e.target.value)} />}
            </Field>
          )}
        </div>
        {g.einlagen.length > 0 && (
          <ScrollTable className="report-table">
            <caption className="small muted" style={{ textAlign: "left", paddingBottom: 4 }}>
              Bisher eingetragen
            </caption>
            <thead>
              <tr>
                <th scope="col">Ab</th>
                <th scope="col" className="num">
                  Einlage
                </th>
                {kommanditist && (
                  <th scope="col" className="num">
                    Haftsumme
                  </th>
                )}
                <th scope="col">
                  <span className="visually-hidden">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {g.einlagen.map((e) => (
                <tr key={e.id}>
                  <td>{formatDate(e.validFrom)}</td>
                  <td className="num">{formatEuro(e.agreed)}</td>
                  {kommanditist && <td className="num">{e.liability === null ? "–" : formatEuro(e.liability)}</td>}
                  <td className="num">
                    <button
                      type="button"
                      className="btn btn-icon btn-danger"
                      disabled={busy}
                      aria-label={`Eintrag ab ${formatDate(e.validFrom)} entfernen`}
                      onClick={() =>
                        void run(async () => {
                          await loeschen({ data: e.id });
                          await onDone();
                        }).then((gut) => gut && onClose())
                      }
                    >
                      <Icon name="trash" size={16} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </ScrollTable>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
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
