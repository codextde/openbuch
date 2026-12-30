import { formatEuro, parseEuro } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { groupedIban } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getTopfUeberweisung, moveTopfFn } from "../../server/functions/toepfe.ts";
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

/** Den Topf aufs Rücklagekonto überweisen: Code für die Banking-App, danach leert sich der Topf */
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
  const { topf, konto, name, iban, betrag, zweck, svg } = angaben;
  const erledigt = () =>
    void run(async () => {
      await bewegen({ data: { topfId, betrag: -betrag, notiz: `Überwiesen auf ${konto}` } });
      await onDone();
    }).then((gut) => gut && onClose());
  return (
    <FormDialog open title={`„${topf}“ überweisen`} onClose={onClose} gesperrt={busy}>
      <p className="small muted">Scanne den Code mit deiner Banking-App oder übernimm die Angaben. OpenBuch überweist nichts selbst.</p>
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
        <button type="button" className="btn btn-primary" disabled={busy} onClick={erledigt}>
          Überwiesen, Topf leeren
        </button>
      </div>
    </FormDialog>
  );
}
