import { formatEuro, parseEuro } from "@haben/core";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { groupedIban } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { type getTopfUeberweisung, moveTopfFn } from "../../server/functions/toepfe.ts";
import { bereiteTopfUeberweisungVorFn } from "../../server/functions/zahlungen.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import type { TopfZeile } from "./topf-eingabe.ts";

/** Geld von Hand hineinlegen oder herausnehmen */
export function BewegungDialog({
  topf,
  hinein,
  onClose,
  onDone,
}: {
  topf: Pick<TopfZeile, "id" | "name" | "stand">;
  hinein: boolean;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const bewegen = useServerFn(moveTopfFn);
  const { busy, notice, run } = useAction();
  const [betrag, setBetrag] = useState("");
  const [notiz, setNotiz] = useState("");
  const cent = parseEuro(betrag);
  const zuViel = !hinein && cent !== null && cent > topf.stand;
  const { form, error, check } = useSubmitCheck({
    betrag: cent === null || cent <= 0 ? "Gib einen Betrag über 0 € an." : zuViel ? `Im Topf sind ${formatEuro(topf.stand)}.` : null,
  });
  const titel = hinein ? `In „${topf.name}“ legen` : `Aus „${topf.name}“ nehmen`;
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await bewegen({ data: { topfId: topf.id, betrag: hinein ? cent! : -cent!, notiz } });
      await onDone();
    }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <p className="small muted">Das Geld bleibt auf dem Konto, gebucht wird nichts.</p>
        <Field label="Betrag (€)" error={error("betrag")}>
          {(control) => <input {...control} className="num" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
        </Field>
        <Field label="Notiz">{(control) => <input {...control} value={notiz} maxLength={200} onChange={(e) => setNotiz(e.target.value)} />}</Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {hinein ? "Hineinlegen" : "Herausnehmen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type Ueberweisung = Awaited<ReturnType<typeof getTopfUeberweisung>>;

/**
 * Den Topf aufs Rücklagekonto überweisen: als vorbereitete Überweisung, die danach eine Person freigibt, oder mit dem Code für
 * die Banking-App. Der Topf leert sich mit der ausgeführten Überweisung, beim Code auf Knopfdruck.
 */
export function UeberweisungDialog({
  topfId,
  angaben,
  onClose,
  onDone,
}: {
  topfId: string;
  angaben: Ueberweisung;
  onClose: () => void;
  onDone: () => Promise<unknown>;
}) {
  const bewegen = useServerFn(moveTopfFn);
  const { busy, notice, run } = useAction();
  const { topf, konto, name, iban, betrag, zweck, svg, vonKonten } = angaben;
  const vorbereiten = useServerFn(bereiteTopfUeberweisungVorFn);
  const navigate = useNavigate();
  const ueberweist = useRecht("zahlungen");
  const [vonKontoId, setVonKontoId] = useState(vonKonten[0]?.id ?? "");
  const vorbereitet = () =>
    void run(async () => {
      const { id } = await vorbereiten({ data: { topfId, vonKontoId } });
      await navigate({ to: "/ueberweisungen", search: { zahlung: `eigen:${id}` } });
    });
  const erledigt = () =>
    void run(async () => {
      await bewegen({ data: { topfId, betrag: -betrag, notiz: `Überwiesen auf ${konto}` } });
      await onDone();
    }).then((gut) => gut && onClose());
  return (
    <FormDialog open title={`„${topf}“ überweisen`} onClose={onClose} gesperrt={busy}>
      {ueberweist && vonKonten.length > 0 && (
        <>
          <Field label="Von welchem Konto">
            {(control) => (
              <select {...control} value={vonKontoId} onChange={(e) => setVonKontoId(e.target.value)}>
                {vonKonten.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <div className="actions" style={{ justifyContent: "flex-start" }}>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={vorbereitet}>
              Überweisung vorbereiten
            </button>
          </div>
          <p className="small muted">
            Sie steht danach unter Überweisungen. Geld bewegt sich erst, wenn du sie dort freigibst; mit der Abbuchung leert sich der Topf.
          </p>
        </>
      )}
      <p className="small muted">{ueberweist && vonKonten.length > 0 ? "Oder scanne" : "Scanne"} den Code mit deiner Banking-App oder übernimm die Angaben.</p>
      <div className="topf-ueberweisung">
        <div
          className="girocode"
          role="img"
          aria-label={`GiroCode über ${formatEuro(betrag)}`}
          // biome-ignore lint/security/noDangerouslySetInnerHtml: SVG aus dem eigenen Generator
          dangerouslySetInnerHTML={{ __html: svg }}
        />
        <dl className="small">
          <dt>Empfänger</dt>
          <dd>{name}</dd>
          <dt>{konto}</dt>
          <dd className="mono">{groupedIban(iban)}</dd>
          <dt>Betrag</dt>
          <dd>{formatEuro(betrag)}</dd>
          <dt>Verwendungszweck</dt>
          <dd>{zweck}</dd>
        </dl>
      </div>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>
          Schließen
        </button>
        <button type="button" className="btn" disabled={busy} onClick={erledigt}>
          Per Code überwiesen, Topf leeren
        </button>
      </div>
    </FormDialog>
  );
}
