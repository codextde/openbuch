import { type Cents, formatDecimal, formatEuro, KASSEN_BEWEGUNGEN, type KassenBewegung, parseEuro, type VerkaufsSteuer } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import { fehlerFelder } from "../../lib/format.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bewegeKassengeldFn, kassiereRechnungFn, sucheRechnungFuerKasse } from "../../server/functions/ladenkasse.ts";
import { Bargeldgrenze } from "./Bezahlen.tsx";
import type { LetzterBeleg } from "./daten.ts";
import { SchonErfasst, useKennung } from "./SchonErfasst.tsx";
import type { NeueWare } from "./use-verkauf.ts";
import { kassenfehler } from "./verbindung.ts";

const betragFehler = (text: string): string | null => {
  const betrag = parseEuro(text);
  return betrag === null || betrag <= 0 ? "Trag den Betrag ein, etwa 4,50." : null;
};

const KURZ: Record<VerkaufsSteuer, string> = { voll: "19 %", ermaessigt: "7 %", nullsatz: "0 %", steuerfrei: "steuerfrei", kleinunternehmer: "ohne" };

/** Etwas verkaufen, das kein Artikel ist. Ohne Bezeichnung geht es nicht: Der Beleg muss sagen, was verkauft wurde */
export function FreierBetrag({
  betrag: vorgabe,
  steuern,
  onClose,
  onWare,
}: {
  betrag: Cents | null;
  steuern: readonly VerkaufsSteuer[];
  onClose: () => void;
  onWare: (ware: NeueWare) => void;
}) {
  const [betrag, setBetrag] = useState(vorgabe === null ? "" : formatDecimal(vorgabe));
  const [text, setText] = useState("");
  const [steuer, setSteuer] = useState<VerkaufsSteuer>(steuern[0]!);
  const pruefung = useSubmitCheck({
    betrag: betragFehler(betrag),
    text: text.trim() ? null : "Was verkaufst du? Die Bezeichnung steht auf dem Beleg.",
  });
  return (
    <FormDialog open title="Freier Betrag" onClose={onClose}>
      <form
        ref={pruefung.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!pruefung.check()) return;
          onWare({ art: "frei", text: text.trim(), preis: parseEuro(betrag)!, steuer });
          onClose();
        }}
      >
        <Field label="Betrag (€)" error={pruefung.error("betrag")}>
          {(feld) => <input {...feld} type="text" inputMode="decimal" autoComplete="off" required value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
        </Field>
        <Field label="Bezeichnung" error={pruefung.error("text")}>
          {(feld) => <input {...feld} type="text" maxLength={120} required value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        {steuern.length > 1 && (
          <Optionsfelder label="Umsatzsteuer" value={steuer} onChange={setSteuer} options={steuern.map((s) => ({ value: s, label: KURZ[s] }))} />
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Hinzufügen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

interface FertigProps {
  kasseId: string;
  onClose: () => void;
  onFertig: (beleg: LetzterBeleg) => void;
}

/** Wechselgeld, Geld zur Bank, Privates: Auch das ist ein Beleg und wird signiert */
export function GeldBewegen({ kasseId, arten, bargeld, onClose, onFertig }: FertigProps & { arten: readonly KassenBewegung[]; bargeld: Cents }) {
  const bewege = useServerFn(bewegeKassengeldFn);
  const [art, setArt] = useState<KassenBewegung>(arten[0]!);
  const [betrag, setBetrag] = useState("");
  const [notiz, setNotiz] = useState("");
  const { id, schon, pruefeFehler } = useKennung();
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  /** So viel Bargeld steht nicht im Kassenbuch: Der Kassierer hat es gelesen und bucht es trotzdem */
  const [trotzdem, setTrotzdem] = useState(false);
  const pruefung = useSubmitCheck({ betrag: betragFehler(betrag) });
  const absenden = async () => {
    setBusy(true);
    setFehler(null);
    try {
      onFertig(await bewege({ data: { id, kasseId, art, betrag: parseEuro(betrag)!, notiz, trotzdem } }));
      onClose();
    } catch (error) {
      setFehler(kassenfehler(error));
      pruefeFehler(error);
      setTrotzdem(fehlerFelder(error).includes("trotzdem"));
      setBusy(false);
    }
  };
  const neu =
    <T,>(setze: (wert: T) => void) =>
    (wert: T) => {
      setze(wert);
      setTrotzdem(false);
      setFehler(null);
    };
  return (
    <FormDialog open title="Geld bewegen" onClose={onClose} gesperrt={busy}>
      <form
        ref={pruefung.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pruefung.check()) void absenden();
        }}
      >
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <p className="muted small">In der Kasse sind {formatEuro(bargeld)}.</p>
          <Field label="Was passiert mit dem Geld?" hint={KASSEN_BEWEGUNGEN[art].hinweis} announceHint>
            {(feld) => (
              <Select
                {...feld}
                value={art}
                onChange={(wert) => neu(setArt)(wert as KassenBewegung)}
                options={arten.map((a) => ({ value: a, label: KASSEN_BEWEGUNGEN[a].label }))}
              />
            )}
          </Field>
          <Field label="Betrag (€)" error={pruefung.error("betrag")}>
            {(feld) => (
              <input {...feld} type="text" inputMode="decimal" autoComplete="off" required value={betrag} onChange={(e) => neu(setBetrag)(e.target.value)} />
            )}
          </Field>
          <Field label="Notiz (optional)">
            {(feld) => <input {...feld} type="text" maxLength={200} value={notiz} onChange={(e) => setNotiz(e.target.value)} />}
          </Field>
          {fehler && (
            <p className="banner banner-danger" role="alert">
              {fehler}
            </p>
          )}
          {schon && <SchonErfasst id={schon} />}
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird gespeichert …" : trotzdem ? "Trotzdem speichern" : schon ? "Zusätzlich erfassen" : "Speichern"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type OffeneRechnung = Awaited<ReturnType<typeof sucheRechnungFuerKasse>>;

function knopf(rechnung: OffeneRechnung | null, busy: boolean): string {
  if (!rechnung) return busy ? "Wird gesucht …" : "Rechnung suchen";
  if (rechnung.auszahlen) return busy ? "Wird erstattet …" : "Erstatten";
  return busy ? "Wird kassiert …" : "Kassieren";
}

/** Ein Kunde bezahlt eine Rechnung bar oder bekommt zu einer Stornorechnung sein Geld zurück. Verkauft wird dabei nichts. Gesucht wird mit Nummer und Betrag der Rechnung, die der Kunde mitbringt */
export function RechnungKassieren({ kasseId, heute, onClose, onFertig }: FertigProps & { heute: string }) {
  const suche = useServerFn(sucheRechnungFuerKasse);
  const kassiere = useServerFn(kassiereRechnungFn);
  const [nummer, setNummer] = useState("");
  const [brutto, setBrutto] = useState("");
  const [rechnung, setRechnung] = useState<OffeneRechnung | null>(null);
  const [betrag, setBetrag] = useState("");
  const { id, schon, pruefeFehler } = useKennung();
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const cents = parseEuro(betrag);
  const pruefung = useSubmitCheck({
    nummer: nummer.trim() ? null : "Trag die Nummer ein, die auf der Rechnung steht.",
    brutto: betragFehler(brutto),
    betrag: rechnung
      ? (betragFehler(betrag) ?? (cents! > rechnung.offen ? `${rechnung.auszahlen ? "Zu erstatten" : "Offen"} sind nur ${formatEuro(rechnung.offen)}.` : null))
      : null,
  });
  const absenden = async () => {
    setBusy(true);
    setFehler(null);
    try {
      if (!rechnung) {
        const gefunden = await suche({ data: { nummer, betrag: parseEuro(brutto)! } });
        setRechnung(gefunden);
        setBetrag(formatDecimal(gefunden.offen));
        setBusy(false);
        return;
      }
      onFertig(await kassiere({ data: { id, kasseId, invoiceId: rechnung.id, betrag: cents!, auszahlen: rechnung.auszahlen } }));
      onClose();
    } catch (error) {
      setFehler(kassenfehler(error));
      pruefeFehler(error);
      setBusy(false);
    }
  };
  return (
    <FormDialog open title="Rechnung kassieren" onClose={onClose} gesperrt={busy}>
      <form
        ref={pruefung.form}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (pruefung.check()) void absenden();
        }}
      >
        <fieldset className="fieldset-plain stack" disabled={busy}>
          <Field label="Rechnungsnummer" error={pruefung.error("nummer")}>
            {(feld) => (
              <input
                {...feld}
                type="text"
                autoComplete="off"
                maxLength={50}
                required
                value={nummer}
                onChange={(event) => {
                  setNummer(event.target.value);
                  setRechnung(null);
                }}
              />
            )}
          </Field>
          <Field label="Rechnungsbetrag (€)" hint="Beides steht auf der Rechnung des Kunden." error={pruefung.error("brutto")}>
            {(feld) => (
              <input
                {...feld}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                required
                value={brutto}
                onChange={(event) => {
                  setBrutto(event.target.value);
                  setRechnung(null);
                }}
              />
            )}
          </Field>
          {rechnung && (
            <>
              <p role="status">
                {rechnung.kunde}, {rechnung.auszahlen ? "zu erstatten" : "offen"} sind {formatEuro(rechnung.offen)}.
              </p>
              <Field label={rechnung.auszahlen ? "Bar erstattet (€)" : "Bar bezahlt (€)"} error={pruefung.error("betrag")}>
                {(feld) => (
                  <input {...feld} type="text" inputMode="decimal" autoComplete="off" required value={betrag} onChange={(e) => setBetrag(e.target.value)} />
                )}
              </Field>
              <Bargeldgrenze betrag={cents ?? 0} heute={heute} />
            </>
          )}
          {fehler && (
            <p className="banner banner-danger" role="alert">
              {fehler}
            </p>
          )}
          {schon && <SchonErfasst id={schon} />}
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {schon && !busy ? "Zusätzlich erfassen" : knopf(rechnung, busy)}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
