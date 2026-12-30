import { type Cents, formatEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { type Notice, useAction } from "../../lib/use-action.ts";
import { zahleLohnBarFn } from "../../server/functions/lohn-zahlungen.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/* Lohn aus der Kasse auszahlen und die Quittung dazu */

export interface BarZahlung {
  payslipId: string;
  name: string;
  amount: Cents;
}

export function LohnBarDialog(props: {
  zahlung: BarZahlung;
  /** Steht schon in einer SEPA-Datei: sonst wird doppelt gezahlt */
  inDatei: boolean;
  /** Was vorher zu prüfen ist, etwa eine Lohnzahlung, die niemandem zuzuordnen ist */
  frage: string | null;
  today: string;
  onClose: () => void;
  onNotice: (n: Notice) => void;
}) {
  const { zahlung: z } = props;
  const router = useRouter();
  const zahle = useServerFn(zahleLohnBarFn);
  const { busy, notice, run } = useAction();
  const [date, setDate] = useState(props.today);

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      const { nummer } = await zahle({ data: { payslipId: z.payslipId, date, trotzdem: props.inDatei || props.frage !== null } });
      await router.invalidate();
      props.onClose();
      props.onNotice({ tone: "ok", text: `${formatEuro(z.amount)} an ${z.name} bar ausgezahlt, Kassenbuch Nr. ${nummer}. Lass die Quittung unterschreiben.` });
    });
  }

  return (
    <FormDialog open title={`${z.name} bar auszahlen`} onClose={props.onClose} gesperrt={busy}>
      <form noValidate onSubmit={onSubmit}>
        <p style={{ margin: 0 }}>
          OpenBuch trägt {formatEuro(z.amount)} als Ausgabe ins Kassenbuch ein. Die Quittung zum Unterschreiben steht danach an der Zeile.
        </p>
        {props.inDatei && (
          <div className="banner" role="note">
            Für {z.name} gibt es schon eine SEPA-Datei. Zahle nur bar aus, wenn die Überweisung nicht rausging.
          </div>
        )}
        {props.frage && (
          <div className="banner" role="note">
            {props.frage}.
          </div>
        )}
        <Field label="Ausgezahlt am">{(control) => <DatumFeld {...control} value={date} max={props.today} required onChange={setDate} />}</Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={props.onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Bar auszahlen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

export const BarVermerk = ({ payslipId, name, bar }: { payslipId: string; name: string; bar: { nummer: number; datum: string } }) => (
  <>
    <span className="small">
      Bar ausgezahlt am {formatDate(bar.datum)}, Kassenbuch Nr. {bar.nummer}
    </span>
    <NewTabLink
      className="small"
      style={{ alignSelf: "flex-start", minHeight: 24 }}
      href={`/api/lohn/quittung/${payslipId}`}
      aria-label={`Quittung für ${name}`}
    >
      Quittung
    </NewTabLink>
  </>
);
