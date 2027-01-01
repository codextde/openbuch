import { type Cents, formatDecimal, formatEuro, parseEuro } from "@haben/core";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { gegebenVorschlaege } from "./eingabe.ts";

interface Props {
  summe: Cents;
  busy: boolean;
  fehler: string | null;
  onClose: () => void;
}

const Fehler = ({ text }: { text: string | null }) =>
  text && (
    <p className="banner banner-danger" role="alert">
      {text}
    </p>
  );

/** Bar: ein Tipp auf den Schein, den der Kunde gibt, schließt den Verkauf ab; andere Beträge tippt man ein */
export function BarBezahlen({ summe, busy, fehler, onClose, onBezahlt }: Props & { onBezahlt: (gegeben: Cents | null) => void }) {
  const [text, setText] = useState("");
  const gegeben = text.trim() ? parseEuro(text) : null;
  const zuWenig = gegeben !== null && gegeben < summe;
  const pruefung = useSubmitCheck({
    gegeben:
      text.trim() && gegeben === null ? "Trag ein, was der Kunde gibt, etwa 20,00." : zuWenig ? `Das sind ${formatEuro(summe - gegeben)} zu wenig.` : null,
  });
  return (
    <FormDialog open title="Bar bezahlen" onClose={onClose} gesperrt={busy}>
      <form
        ref={pruefung.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pruefung.check()) onBezahlt(gegeben);
        }}
      >
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <p className="lk-gross">{formatEuro(summe)}</p>
          <div className="lk-scheine">
            <button type="button" className="btn" onClick={() => onBezahlt(null)}>
              Passend
            </button>
            {gegebenVorschlaege(summe).map((betrag) => (
              <button key={betrag} type="button" className="btn" onClick={() => onBezahlt(betrag)}>
                {formatDecimal(betrag).replace(/,00$/, "")} €
              </button>
            ))}
          </div>
          <Field label="Gegeben (€)" hint="Leer heißt passend." error={pruefung.error("gegeben")}>
            {(feld) => <input {...feld} type="text" inputMode="decimal" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} />}
          </Field>
          <p className="lk-rueckgeld" aria-live="polite">
            Rückgeld <strong>{formatEuro(gegeben !== null && !zuWenig ? gegeben - summe : 0)}</strong>
          </p>
          <Fehler text={fehler} />
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Zurück
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird kassiert …" : "Kassieren"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Karte am eigenen Gerät des Händlers: Der Verkauf endet erst, wenn das Gerät die Zahlung bestätigt hat */
export function KarteBezahlen({ summe, busy, fehler, onClose, onBezahlt }: Props & { onBezahlt: () => void }) {
  return (
    <FormDialog open title="Mit Karte bezahlen" onClose={onClose} gesperrt={busy}>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          onBezahlt();
        }}
      >
        <div className="stack">
          <p className="lk-gross">{formatEuro(summe)}</p>
          <p>Tippe den Betrag in dein Kartengerät. Erst wenn es die Zahlung bestätigt, tippst du auf „Bezahlt“.</p>
          <Fehler text={fehler} />
        </div>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Zurück
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird kassiert …" : "Bezahlt"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
