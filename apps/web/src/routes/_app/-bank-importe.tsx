import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useCallback, useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { errorMessage, formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getDateiImporte, nimmImportZurueckFn } from "../../server/functions/bank-importe.ts";

type Import = Awaited<ReturnType<typeof getDateiImporte>>[number];

const umsaetze = (n: number) => (n === 1 ? "1 Umsatz" : `${n} Umsätze`);

/** Importierte Dateien eines Kontos; eine falsch gelesene nimmt man hier zurück */
export function ImporteDialog({ konto, onClose }: { konto: { id: string; name: string }; onClose: () => void }) {
  const laden = useServerFn(getDateiImporte);
  const zuruecknehmen = useServerFn(nimmImportZurueckFn);
  const router = useRouter();
  const { busy, notice, setNotice, run } = useAction();
  const [importe, setImporte] = useState<Import[] | null>(null);
  const [auswahl, setAuswahl] = useState<Import | null>(null);
  const [grund, setGrund] = useState("");
  const { form, check } = useSubmitCheck({}, { feldregeln: true });

  const holen = useCallback(
    () =>
      laden({ data: konto.id }).then(setImporte, (error: unknown) => {
        setImporte([]);
        setNotice({ tone: "danger", text: errorMessage(error) });
      }),
    [laden, konto.id, setNotice],
  );
  useEffect(() => {
    void holen();
  }, [holen]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!auswahl || !check()) return;
    void run(
      async () => {
        const { umsaetze: anzahl } = await zuruecknehmen({ data: { importId: auswahl.id, grund } });
        setAuswahl(null);
        setGrund("");
        await Promise.all([holen(), router.invalidate()]);
        return anzahl;
      },
      `Import zurückgenommen: ${umsaetze(auswahl.umsaetze)}. Du kannst die Datei jetzt neu importieren.`,
    );
  }

  if (auswahl)
    return (
      <FormDialog key="zurueck" open title="Import zurücknehmen?" gesperrt={busy} onClose={() => setAuswahl(null)}>
        <form ref={form} onSubmit={onSubmit} noValidate>
          <p style={{ marginBottom: 0 }}>
            <strong>{auswahl.filename}</strong>{" "}
            {auswahl.umsaetze === 0
              ? "hat nur Umsätze enthalten, die es schon gab. Zurückgenommen steht sie der Rücknahme einer früheren Datei nicht mehr im Weg."
              : `hat ${umsaetze(auswahl.umsaetze)} angelegt. Jeder bekommt am selben Tag eine Gegenzeile und ist mit ihr verrechnet. Der Kontostand ist danach wie vor dem Import.`}{" "}
            Gelöscht wird nichts, und rückgängig machen lässt es sich nicht.
          </p>
          <Field label="Grund">
            {(control) => (
              <input {...control} required maxLength={300} value={grund} onChange={(e) => setGrund(e.target.value)} placeholder="Vorzeichen vertauscht" />
            )}
          </Field>
          <NoticeBanner notice={notice} />
          <div className="actions">
            <button type="button" className="btn" disabled={busy} onClick={() => setAuswahl(null)}>
              Abbrechen
            </button>
            <button type="submit" className="btn btn-danger" disabled={busy}>
              Import zurücknehmen
            </button>
          </div>
        </form>
      </FormDialog>
    );

  return (
    <FormDialog key="liste" open title={`Importierte Dateien: ${konto.name}`} onClose={onClose}>
      <form onSubmit={(event) => event.preventDefault()} noValidate>
        <NoticeBanner notice={notice} />
        {importe === null && <p className="muted">Wird geladen …</p>}
        {importe?.length === 0 && <p className="muted">Auf dieses Konto ist noch keine Datei importiert.</p>}
        {importe !== null && importe.length > 0 && (
          <ul className="regel-liste">
            {importe.map((eintrag) => (
              <li key={eintrag.id} className="regel-zeile">
                <div className="regel-text">
                  <strong>{eintrag.filename}</strong>
                  <span className="muted small">
                    {eintrag.formatName} · {formatDateTime(eintrag.createdAt)} · {umsaetze(eintrag.umsaetze)}
                    {eintrag.periodFrom && eintrag.periodTo && ` · ${formatDate(eintrag.periodFrom)} bis ${formatDate(eintrag.periodTo)}`}
                  </span>
                  {eintrag.zurueckgenommen && (
                    <span className="small">
                      Zurückgenommen am {formatDateTime(eintrag.zurueckgenommen.am)}: {eintrag.zurueckgenommen.grund}
                    </span>
                  )}
                  {eintrag.sperre && <span className="small muted">{eintrag.sperre}</span>}
                </div>
                {!eintrag.zurueckgenommen && !eintrag.sperre && (
                  <button type="button" className="btn btn-sm" aria-label={`${eintrag.filename} zurücknehmen`} onClick={() => setAuswahl(eintrag)}>
                    Zurücknehmen …
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Schließen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
