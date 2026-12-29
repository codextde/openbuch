import { addDays, formatEuro, formatHundredths, parsePercent, prozentText, roundHalfAwayFromZero } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { getDocumentDetail } from "../../server/functions/documents.ts";
import { saveSkonto } from "../../server/functions/openbuch-belege.ts";

type Detail = Awaited<ReturnType<typeof getDocumentDetail>>;

const FRISTEN = [7, 10, 14];

const abzug = (gross: number, satz: number) => roundHalfAwayFromZero((gross * satz) / 10_000);

/** „2 % Skonto bis 12.01.2027, 4,31 €“ unter der Fälligkeit; bei offenem Formular mit dem Knopf zum Eintragen, sonst nichts */
export function skontoHinweis(data: Detail, gesperrt: boolean): ReactNode {
  const { angabe, eRechnung, hindernis } = data.openbuch.skonto;
  if (hindernis || (gesperrt && !angabe && eRechnung.length === 0)) return null;
  return <SkontoZeile data={data} gilt={angabe ?? eRechnung[0]} gesperrt={gesperrt} />;
}

function SkontoZeile({ data, gilt, gesperrt }: { data: Detail; gilt: { satz: number; bis: string } | undefined; gesperrt: boolean }) {
  const [offen, setOffen] = useState(false);
  const { gross, currency } = data.document;
  return (
    <>
      {gilt && (
        <>
          {prozentText(gilt.satz / 100)} % Skonto bis {formatDate(gilt.bis)}
          {currency === "EUR" && gross > 0 && `, ${formatEuro(abzug(gross, gilt.satz))}`}{" "}
        </>
      )}
      {!gesperrt && (
        <button type="button" className="link-button" onClick={() => setOffen(true)}>
          {gilt ? "Skonto ändern" : "Skonto eintragen"}
        </button>
      )}
      {offen && <SkontoDialog data={data} onClose={() => setOffen(false)} />}
    </>
  );
}

/** Satz und letzter Tag des Skontos; geht auch am gebuchten Beleg, denn gebucht wird erst die gekürzte Zahlung */
export function SkontoDialog({ data, onClose }: { data: Detail; onClose: () => void }) {
  const router = useRouter();
  const save = useServerFn(saveSkonto);
  const { document: doc } = data;
  const { angabe, eRechnung } = data.openbuch.skonto;
  const start = angabe ?? eRechnung[0];
  const [satz, setSatz] = useState(start ? formatHundredths(start.satz).replace(/,00$/, "") : "");
  const [bis, setBis] = useState(start?.bis ?? "");
  const { busy, notice, run } = useAction();
  const percent = parsePercent(satz);
  const gueltig = percent !== null && percent > 0 && percent < 10_000;
  const pruefung = useSubmitCheck({
    satz: gueltig ? null : "Trag den Satz ein, etwa 2.",
    bis: !bis ? "Trag den letzten Tag der Skontofrist ein." : doc.documentDate && bis < doc.documentDate ? "Die Frist endet vor dem Belegdatum." : null,
  });

  async function speichern(skonto: { satz: number; bis: string } | null) {
    const ok = await run(async () => {
      await save({ data: { id: doc.id, skonto } });
      await router.invalidate({ sync: true });
    });
    if (ok) onClose();
  }
  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pruefung.check() && percent !== null) void speichern({ satz: percent, bis });
  }

  return (
    <FormDialog open title="Skonto" onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} className="stack" onSubmit={onSubmit} noValidate>
        <Field
          label="Skonto in %"
          error={pruefung.error("satz")}
          hint={gueltig && doc.gross > 0 && doc.currency === "EUR" ? `Das sind ${formatEuro(abzug(doc.gross, percent))}.` : undefined}
        >
          {(control) => <input {...control} inputMode="decimal" placeholder="z. B. 2" value={satz} onChange={(e) => setSatz(e.target.value)} />}
        </Field>
        <Field label="Zahlbar bis" error={pruefung.error("bis")}>
          {(control) => <DatumFeld {...control} value={bis} onChange={setBis} />}
        </Field>
        {doc.documentDate && (
          <div className="skonto-fristen">
            <span className="small muted">Ab Belegdatum:</span>
            {FRISTEN.map((tage) => (
              <button key={tage} type="button" className="link-button small" onClick={() => setBis(addDays(doc.documentDate!, tage))}>
                {tage} Tage
              </button>
            ))}
          </div>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Beim Überweisen kannst du das Skonto dann abziehen. Gebucht wird es mit der gekürzten Zahlung.
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {angabe && (
            <button type="button" className="btn btn-danger" disabled={busy} onClick={() => void speichern(null)}>
              Entfernen
            </button>
          )}
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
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
