import { bargeldGrenzeHinweis, type Cents, formatDecimal, formatEuro, parseEuro } from "@haben/core";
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

/** Bargeld über 10.000 € nimmt ein Händler ab Juli 2027 nicht mehr an (Art. 80 VO (EU) 2024/1624) */
export function Bargeldgrenze({ betrag, heute }: { betrag: Cents; heute: string }) {
  const hinweis = bargeldGrenzeHinweis(betrag, heute);
  return (
    hinweis && (
      <p className="banner banner-warn" role="status">
        {hinweis}
      </p>
    )
  );
}

/** Bar: ein Tipp auf den Schein, den der Kunde gibt, schließt den Verkauf ab; andere Beträge tippt man ein */
export function BarBezahlen({ summe, heute, busy, fehler, onClose, onBezahlt }: Props & { heute: string; onBezahlt: (gegeben: Cents | null) => void }) {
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
          <Bargeldgrenze betrag={summe} heute={heute} />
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
export function KarteBezahlen({
  summe,
  geraet,
  busy,
  fehler,
  onClose,
  onBezahlt,
}: Props & {
  /** Gerät, das die Karten dieser Kasse sonst belastet: An ihm vorbei geht es nur mit einem Grund */
  geraet: string | null;
  onBezahlt: (ohneGeraet: string) => void;
}) {
  const [grund, setGrund] = useState("");
  const pruefung = useSubmitCheck({ grund: geraet && grund.trim().length < 3 ? "Schreib kurz dazu, warum." : null });
  return (
    <FormDialog open title="Mit Karte bezahlen" onClose={onClose} gesperrt={busy}>
      <form
        ref={pruefung.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pruefung.check()) onBezahlt(geraet ? grund.trim() : "");
        }}
      >
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <p className="lk-gross">{formatEuro(summe)}</p>
          <p>Tippe den Betrag in {geraet ? "ein anderes" : "dein"} Kartengerät. Erst wenn es die Zahlung bestätigt, tippst du auf „Bezahlt“.</p>
          {geraet && (
            <Field label={`Warum nicht über „${geraet}“?`} hint="Der Inhaber sieht das beim Abschluss." error={pruefung.error("grund")}>
              {(feld) => <input {...feld} type="text" maxLength={200} required value={grund} onChange={(event) => setGrund(event.target.value)} />}
            </Field>
          )}
          <Fehler text={fehler} />
        </fieldset>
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
