import { amountError, formatDecimal, formatEuro, isKapitalgesellschaft, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { FormUnavailable } from "../../components/SendMailUnavailable.tsx";
import { useGbrPartnerFeld } from "../../components/GbrPartnerSelect.tsx";
import { errorMessage } from "../../lib/format.ts";
import { getPrivatOffen, privatZahlenFn } from "../../server/functions/openbuch-ohne-datei.ts";

type Offen = NonNullable<Awaited<ReturnType<typeof getPrivatOffen>>>;

const titelVon = (offen: number) => (offen < 0 ? "Privat zurückgezahlt" : "Privat erhalten");

/** Knopf an der Rechnung: Das Geld kam auf ein privates Konto oder bar an dich, oder du hast eine Gutschrift privat ausgezahlt */
export function PrivatZahlung({ invoiceId, offen }: { invoiceId: string; offen: number }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        {titelVon(offen)}
      </button>
      {open && <Dialog invoiceId={invoiceId} titel={titelVon(offen)} onClose={() => setOpen(false)} />}
    </>
  );
}

function Dialog({ invoiceId, titel, onClose }: { invoiceId: string; titel: string; onClose: () => void }) {
  const laden = useServerFn(getPrivatOffen);
  const [stand, setStand] = useState<Offen | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    laden({ data: invoiceId }).then(
      (offen) => (offen ? setStand(offen) : setError("Zu dieser Rechnung ist nichts mehr offen.")),
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [laden, invoiceId]);
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      {stand ? (
        <Formular invoiceId={invoiceId} stand={stand} busy={busy} setBusy={setBusy} onClose={onClose} />
      ) : (
        <div className="form-dialog-message">
          <FormUnavailable loading={!error} error={error} onCancel={onClose} />
        </div>
      )}
    </FormDialog>
  );
}

function Formular({
  invoiceId,
  stand,
  busy,
  setBusy,
  onClose,
}: {
  invoiceId: string;
  stand: Offen;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const zahlen = useServerFn(privatZahlenFn);
  // Je geöffnetem Dialog eine Kennung: Ein zweiter Klick bucht nichts doppelt
  const [id] = useState(() => crypto.randomUUID());
  const [datum, setDatum] = useState(stand.hoechstens);
  const [betrag, setBetrag] = useState(formatDecimal(Math.abs(stand.offen)));
  const [fehler, setFehler] = useState<{ betrag?: string; server?: string }>({});
  const partner = useGbrPartnerFeld(stand.partners, { feldregeln: true });
  const gesellschaft = isKapitalgesellschaft(stand.rechtsform);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!partner.check()) return;
    const cents = parseEuro(betrag);
    if (cents === null || cents <= 0) return setFehler({ betrag: amountError("den Betrag", 119_00) });
    if (cents > Math.abs(stand.offen)) return setFehler({ betrag: `Offen sind nur ${formatEuro(Math.abs(stand.offen))}.` });
    setBusy(true);
    setFehler({});
    try {
      await zahlen({ data: { id, invoiceId, datum, betrag: cents, partnerNumber: partner.partnerNumber } });
      await router.invalidate();
      setBusy(false);
      onClose();
    } catch (error) {
      setFehler({ server: errorMessage(error) });
      setBusy(false);
    }
  }

  return (
    <form ref={partner.form} className="stack" noValidate onSubmit={(event) => void onSubmit(event)}>
      <p className="small muted" style={{ margin: 0 }}>
        {stand.offen > 0
          ? `Für Geld, das nicht auf einem Geschäftskonto angekommen ist. Die Rechnung gilt als bezahlt, das Geld als ${gesellschaft ? "Auszahlung an den Gesellschafter (Verrechnungskonto)" : "Privatentnahme"}.`
          : `Für Geld, das du aus eigener Tasche zurückgegeben hast. Die Gutschrift gilt als ausgezahlt, das Geld als ${gesellschaft ? "Auslage des Gesellschafters (Verrechnungskonto)" : "Privateinlage"}.`}
      </p>
      <div className="form-row cols-2">
        <Field label="Datum">{(control) => <DatumFeld {...control} value={datum} max={stand.hoechstens} onChange={setDatum} required />}</Field>
        <Field label="Betrag" error={fehler.betrag}>
          {(control) => <input {...control} className="amount" inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
        </Field>
      </div>
      {partner.feld}
      {fehler.server && (
        <p className="error" role="alert" style={{ margin: 0 }}>
          {fehler.server}
        </p>
      )}
      <div className="actions">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Bucht …" : "Buchen"}
        </button>
      </div>
    </form>
  );
}
