import { formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { belegUeberFn } from "../../server/functions/posten.ts";

export interface OffenerBeleg {
  id: string;
  name: string;
  offen: number;
}

interface Props {
  title: string;
  /** Was gebucht wird, in einem Satz */
  erklaerung: string;
  ziel: { postenId: string } | { loanId: string };
  belege: readonly OffenerBeleg[];
  heute: string;
  /** Mehr gibt der Posten nicht her; null = keine Grenze */
  hoechstens: number | null;
  onClose: () => void;
}

/** Beleg, den ein Posten oder Darlehen statt der Bank bezahlt hat */
export function BelegUeberDialog({ title, erklaerung, ziel, belege, heute, hoechstens, onClose }: Props) {
  const router = useRouter();
  const zahlen = mitVoranmeldungFrage(useServerFn(belegUeberFn));
  const { busy, notice, run } = useAction();
  const vorschlag = (id: string) => {
    const offen = belege.find((b) => b.id === id)?.offen ?? 0;
    return formatDecimal(hoechstens === null ? offen : Math.min(offen, hoechstens));
  };
  const [documentId, setDocumentId] = useState(belege[0]?.id ?? "");
  const [date, setDate] = useState(heute);
  const [betrag, setBetrag] = useState(() => vorschlag(documentId));
  const cents = parseEuro(betrag);
  const { form, error, check } = useSubmitCheck({
    date: date === "" ? "Das Datum fehlt." : null,
    betrag: cents === null || cents <= 0 ? "Schreib den Betrag wie 1.500,00." : null,
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || cents === null) return;
    void run(async () => {
      await zahlen({ data: { ...ziel, documentId, date, amount: cents } });
      await router.invalidate();
      onClose();
    });
  };
  return (
    <FormDialog open title={title} onClose={onClose} gesperrt={busy}>
      <form ref={form} className="stack" onSubmit={onSubmit} noValidate>
        <p className="small muted">{erklaerung}</p>
        <Field label="Beleg">
          {(control) => (
            <select
              {...control}
              value={documentId}
              onChange={(e) => {
                setDocumentId(e.target.value);
                setBetrag(vorschlag(e.target.value));
              }}
            >
              {belege.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name} · offen {formatEuro(b.offen)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label="Datum" error={error("date")}>
            {(control) => <DatumFeld {...control} max={heute} value={date} onChange={setDate} required />}
          </Field>
          <Field label="Betrag (€)" error={error("betrag")}>
            {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} required />}
          </Field>
        </div>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Buchen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
