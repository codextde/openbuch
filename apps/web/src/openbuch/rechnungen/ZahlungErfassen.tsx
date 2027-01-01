import { amountError, formatDecimal, formatEuro, isEinzelunternehmen, isKapitalgesellschaft, parseEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { useGbrPartnerFeld } from "../../components/GbrPartnerSelect.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import { FormUnavailable } from "../../components/SendMailUnavailable.tsx";
import { errorMessage, formatDate } from "../../lib/format.ts";
import { BUCHUNG_ABGEBROCHEN } from "../../lib/use-action.ts";
import { mitVoranmeldungFrage } from "../../lib/voranmeldung-rueckfrage.ts";
import { createCashInvoiceEntryFn } from "../../server/functions/cash.ts";
import { erstatteBarFn } from "../../server/functions/kasse.ts";
import { bauabzugBuchenFn, getZahlungswege, privatZahlenFn, verrechnenFn } from "../../server/functions/openbuch-ohne-datei.ts";

type Stand = NonNullable<Awaited<ReturnType<typeof getZahlungswege>>>;
type Weg = "privat" | "kasse" | "verrechnung" | "bauabzug";

/** Knopf an der Rechnung: Geld, das nicht über die Bank kam, und Guthaben, das du auszahlst oder verrechnest */
export function ZahlungErfassen({ invoiceId, kasse }: { invoiceId: string; kasse: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>
        Zahlung erfassen
      </button>
      {open && <Dialog invoiceId={invoiceId} kasse={kasse} onClose={() => setOpen(false)} />}
    </>
  );
}

function Dialog({ invoiceId, kasse, onClose }: { invoiceId: string; kasse: boolean; onClose: () => void }) {
  const laden = useServerFn(getZahlungswege);
  const [stand, setStand] = useState<Stand | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    laden({ data: invoiceId }).then(
      (offen) => (offen ? setStand(offen) : setError("Hier ist nichts mehr offen.")),
      (e: unknown) => setError(errorMessage(e)),
    );
  }, [laden, invoiceId]);
  return (
    <FormDialog open title="Zahlung erfassen" onClose={onClose} gesperrt={busy}>
      {stand ? (
        <Formular invoiceId={invoiceId} stand={stand} kasse={kasse} busy={busy} setBusy={setBusy} onClose={onClose} />
      ) : (
        <div className="form-dialog-message">
          <FormUnavailable loading={!error} error={error} onCancel={onClose} />
        </div>
      )}
    </FormDialog>
  );
}

function wegeVon({ offen, gegenbelege, bauabzug }: Stand, kasse: boolean) {
  return [
    { value: "privat" as const, label: offen > 0 ? "Privat erhalten" : "Privat ausgezahlt" },
    ...(kasse ? [{ value: "kasse" as const, label: offen > 0 ? "Bar in die Kasse" : "Bar aus der Kasse" }] : []),
    ...(gegenbelege.length > 0 ? [{ value: "verrechnung" as const, label: "Verrechnung" }] : []),
    ...(bauabzug === null ? [] : [{ value: "bauabzug" as const, label: "Bauabzugsteuer" }]),
  ];
}

function erklaerung(weg: Weg, { offen, rechtsform, ladenkasse }: Stand): string {
  const gesellschaft = isKapitalgesellschaft(rechtsform);
  if (weg === "kasse" && offen > 0 && ladenkasse) return `Bargeld von Kunden nimmt die Ladenkasse „${ladenkasse}“ an, dort unter „Rechnung kassieren“.`;
  if (weg === "kasse") return offen > 0 ? "Die Einnahme steht danach im Kassenbuch." : "Die Auszahlung steht danach im Kassenbuch.";
  if (weg === "verrechnung") return "Kein Geld fließt: Rechnung und Guthaben gleichen sich in dieser Höhe aus.";
  if (weg === "bauabzug") {
    const danach = isEinzelunternehmen(rechtsform)
      ? "Bei dir zählt der Betrag als Privatentnahme, weil er deine Einkommensteuer anzahlt."
      : "Der Betrag steht danach als Forderung an das Finanzamt in den Büchern.";
    return `Der Kunde behält 15 % ein und zahlt sie an dein Finanzamt (§ 48 EStG). ${danach}`;
  }
  return offen > 0
    ? `Für Geld, das nicht auf einem Geschäftskonto angekommen ist. Es zählt als ${gesellschaft ? "Auszahlung an den Gesellschafter (Verrechnungskonto)" : "Privatentnahme"}.`
    : `Für Geld, das du aus eigener Tasche zurückgegeben hast. Es zählt als ${gesellschaft ? "Auslage des Gesellschafters (Verrechnungskonto)" : "Privateinlage"}.`;
}

function Formular({
  invoiceId,
  stand,
  kasse,
  busy,
  setBusy,
  onClose,
}: {
  invoiceId: string;
  stand: Stand;
  kasse: boolean;
  busy: boolean;
  setBusy: (busy: boolean) => void;
  onClose: () => void;
}) {
  const router = useRouter();
  const buchen = useBuchen();
  const wege = wegeVon(stand, kasse);
  const offen = Math.abs(stand.offen);
  // Je geöffnetem Dialog eine Kennung: Ein zweiter Klick bucht nichts doppelt
  const [id] = useState(() => crypto.randomUUID());
  const [weg, setWeg] = useState<Weg>("privat");
  const [gewaehlt, setDatum] = useState<string | null>(null);
  // Die Bauabzugsteuer behält der Kunde mit seiner Zahlung ein
  const datum = gewaehlt ?? (weg === "bauabzug" ? stand.bauabzug?.datum : null) ?? stand.heute;
  const [gegenId, setGegenId] = useState(stand.gegenbelege[0]?.id ?? "");
  const hoechstens = (art: Weg, mit: string) =>
    art === "verrechnung" ? Math.min(offen, Math.abs(stand.gegenbelege.find((b) => b.id === mit)?.offen ?? offen)) : offen;
  const vorschlag = (art: Weg, mit = gegenId) => formatDecimal(art === "bauabzug" ? (stand.bauabzug?.betrag ?? offen) : hoechstens(art, mit));
  const [betrag, setBetrag] = useState(vorschlag("privat"));
  const [fehler, setFehler] = useState<{ betrag?: string; server?: string }>({});
  const partner = useGbrPartnerFeld(weg === "privat" ? stand.partners : null, { feldregeln: true });

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!partner.check()) return;
    const cents = parseEuro(betrag);
    if (cents === null || cents <= 0) return setFehler({ betrag: amountError("den Betrag", 119_00) });
    if (cents > hoechstens(weg, gegenId))
      return setFehler({ betrag: `${weg === "verrechnung" ? "Verrechnen lassen sich höchstens" : "Offen sind nur"} ${formatEuro(hoechstens(weg, gegenId))}.` });
    setBusy(true);
    setFehler({});
    try {
      await buchen(weg, { id, invoiceId, datum, betrag: cents }, { offen: stand.offen, gegenId, partnerNumber: partner.partnerNumber });
      await router.invalidate();
      setBusy(false);
      onClose();
    } catch (error) {
      if (error !== BUCHUNG_ABGEBROCHEN) setFehler({ server: errorMessage(error) });
      setBusy(false);
    }
  }

  return (
    <form ref={partner.form} className="stack" noValidate onSubmit={(event) => void onSubmit(event)}>
      <Optionsfelder
        label={stand.offen > 0 ? "Wie wurde bezahlt?" : "Wie wurde das Guthaben ausgeglichen?"}
        options={wege}
        value={weg}
        onChange={(neu) => {
          setWeg(neu);
          setBetrag(vorschlag(neu));
          setFehler({});
        }}
        describedBy="zahlung-weg"
      />
      <p id="zahlung-weg" className="small muted" style={{ margin: 0 }}>
        {erklaerung(weg, stand)}{" "}
        {weg === "kasse" && stand.offen > 0 && (
          <Link to="/kasse" search={{ rechnung: invoiceId }}>
            Mit Skonto oder Trinkgeld im Kassenbuch erfassen
          </Link>
        )}
      </p>
      {weg === "verrechnung" && (
        <Field label={stand.offen > 0 ? "Mit dem Guthaben" : "Mit der Rechnung"}>
          {(control) => (
            <Select
              {...control}
              value={gegenId}
              options={stand.gegenbelege.map((b) => ({
                value: b.id,
                label: `${b.number} vom ${formatDate(b.issueDate)}, offen ${formatEuro(Math.abs(b.offen))}`,
              }))}
              onChange={(value) => {
                setGegenId(value);
                setBetrag(vorschlag("verrechnung", value));
              }}
            />
          )}
        </Field>
      )}
      <div className="form-row cols-2">
        <Field label="Datum">{(control) => <DatumFeld {...control} value={datum} max={stand.heute} onChange={setDatum} required />}</Field>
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

function useBuchen() {
  const privat = mitVoranmeldungFrage(useServerFn(privatZahlenFn));
  const einnehmen = useServerFn(createCashInvoiceEntryFn);
  const erstatten = useServerFn(erstatteBarFn);
  const verrechnen = mitVoranmeldungFrage(useServerFn(verrechnenFn));
  const bauabzug = mitVoranmeldungFrage(useServerFn(bauabzugBuchenFn));
  return async (
    weg: Weg,
    zahlung: { id: string; invoiceId: string; datum: string; betrag: number },
    { offen, gegenId, partnerNumber }: { offen: number; gegenId: string; partnerNumber: number | undefined },
  ): Promise<unknown> => {
    if (weg === "verrechnung") return verrechnen({ data: { ...zahlung, gegenId } });
    if (weg === "bauabzug") return bauabzug({ data: zahlung });
    if (weg === "privat") return privat({ data: { ...zahlung, partnerNumber } });
    const bar = { invoiceId: zahlung.invoiceId, date: zahlung.datum, amount: zahlung.betrag };
    return offen > 0 ? einnehmen({ data: bar }) : erstatten({ data: { ...bar, offen: -offen } });
  };
}
