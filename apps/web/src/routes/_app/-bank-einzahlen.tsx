import { formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { groupedIban } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { RechtLink } from "../../openbuch/rechte/use-recht.tsx";
import { getEinzahlungsCode } from "../../server/functions/bankwechsel.ts";
import { GirocodeKnoepfe } from "./belege/-girocode-knoepfe.tsx";

/** IBAN zum Kopieren und ein GiroCode, mit dem man von einem anderen Konto auf dieses einzahlt */
export function EinzahlenDialog({ konto, onClose }: { konto: { id: string; name: string; iban: string }; onClose: () => void }) {
  const erzeugen = useServerFn(getEinzahlungsCode);
  const { busy, notice, run, setNotice } = useAction();
  const [betrag, setBetrag] = useState("");
  const [zweck, setZweck] = useState("");
  const [code, setCode] = useState<{ svg: string; betrag: number } | null>(null);
  const cent = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({ betrag: cent === null || cent <= 0 ? "Gib einen Betrag über 0 € an." : null });
  const kopieren = () =>
    void run(async () => {
      await navigator.clipboard.writeText(konto.iban);
      setNotice({ tone: "ok", text: "IBAN kopiert." });
    });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => setCode({ ...(await erzeugen({ data: { id: konto.id, betrag: cent!, zweck } })), betrag: cent! }));
  }
  return (
    <FormDialog open title={konto.name} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={`Auf ${konto.name} einzahlen`}>
        <div className="konto-iban">
          <span className="mono">{groupedIban(konto.iban)}</span>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={kopieren}>
            IBAN kopieren
          </button>
        </div>
        {code ? (
          <>
            <div
              className="einzahlen-code"
              role="img"
              aria-label={`GiroCode über ${formatEuro(code.betrag)}`}
              // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG aus dem eigenen Generator
              dangerouslySetInnerHTML={{ __html: code.svg }}
            />
            <p className="small muted" style={{ margin: 0, textAlign: "center" }}>
              {formatEuro(code.betrag)}. Scanne den Code in der Banking-App des Kontos, von dem das Geld kommt.
            </p>
            <GirocodeKnoepfe iban={konto.iban} betrag={code.betrag} svg={code.svg} />
          </>
        ) : (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Geld von einem anderen Konto holen: Betrag eingeben, Code mit der anderen Banking-App scannen.
            </p>
            <Field label="Betrag (€)" error={error("betrag")}>
              {(control) => <input {...control} className="num" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
            </Field>
            <Field label="Verwendungszweck">
              {(control) => <input {...control} maxLength={140} value={zweck} placeholder="z. B. Privateinlage" onChange={(e) => setZweck(e.target.value)} />}
            </Field>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <RechtLink to="/bank/wechsel" search={{ konto: konto.id }} className="btn" style={{ marginRight: "auto" }}>
            Bank wechseln
          </RechtLink>
          <button type="button" className="btn" disabled={busy} onClick={code ? () => setCode(null) : onClose}>
            {code ? "Anderer Betrag" : "Schließen"}
          </button>
          {code ? (
            <button type="button" className="btn btn-primary" onClick={onClose}>
              Fertig
            </button>
          ) : (
            <button type="submit" className="btn btn-primary" disabled={busy}>
              Code zeigen
            </button>
          )}
        </div>
      </form>
    </FormDialog>
  );
}
