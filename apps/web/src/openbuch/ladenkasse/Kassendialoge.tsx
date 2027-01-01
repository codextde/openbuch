import { type Cents, formatDecimal, formatEuro, KASSEN_BEWEGUNGEN, type KassenBewegung, parseEuro, type VerkaufsSteuer } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import { errorMessage } from "../../lib/format.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { bewegeKassengeldFn, getRechnungenFuerKasse, kassiereRechnungFn } from "../../server/functions/ladenkasse.ts";
import type { LetzterBeleg } from "./daten.ts";
import type { NeueWare } from "./use-verkauf.ts";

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
  const [id] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const pruefung = useSubmitCheck({ betrag: betragFehler(betrag) });
  const absenden = async () => {
    setBusy(true);
    setFehler(null);
    try {
      onFertig(await bewege({ data: { id, kasseId, art, betrag: parseEuro(betrag)!, notiz } }));
      onClose();
    } catch (error) {
      setFehler(errorMessage(error));
      setBusy(false);
    }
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
                onChange={(neu) => setArt(neu as KassenBewegung)}
                options={arten.map((a) => ({ value: a, label: KASSEN_BEWEGUNGEN[a].label }))}
              />
            )}
          </Field>
          <Field label="Betrag (€)" error={pruefung.error("betrag")}>
            {(feld) => (
              <input {...feld} type="text" inputMode="decimal" autoComplete="off" required value={betrag} onChange={(e) => setBetrag(e.target.value)} />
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
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird gespeichert …" : "Speichern"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type OffeneRechnung = Awaited<ReturnType<typeof getRechnungenFuerKasse>>[number];

/** Ein Kunde bezahlt eine Rechnung bar. Verkauft wird dabei nichts, die Rechnung gilt danach als bezahlt */
export function RechnungKassieren({ kasseId, onClose, onFertig }: FertigProps) {
  const lade = useServerFn(getRechnungenFuerKasse);
  const kassiere = useServerFn(kassiereRechnungFn);
  const [rechnungen, setRechnungen] = useState<OffeneRechnung[] | null>(null);
  const [wahl, setWahl] = useState("");
  const [betrag, setBetrag] = useState("");
  const [id] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    lade().then(setRechnungen, (error: unknown) => setFehler(errorMessage(error)));
  }, [lade]);
  const rechnung = rechnungen?.find((r) => r.id === wahl);
  const cents = parseEuro(betrag);
  const pruefung = useSubmitCheck({
    rechnung: rechnung ? null : "Wähle die Rechnung.",
    betrag: betragFehler(betrag) ?? (rechnung && cents! > rechnung.offen ? `Offen sind nur ${formatEuro(rechnung.offen)}.` : null),
  });
  const absenden = async () => {
    setBusy(true);
    setFehler(null);
    try {
      onFertig(await kassiere({ data: { id, kasseId, invoiceId: wahl, betrag: cents! } }));
      onClose();
    } catch (error) {
      setFehler(errorMessage(error));
      setBusy(false);
    }
  };
  const waehle = (neu: string) => {
    setWahl(neu);
    const offen = rechnungen?.find((r) => r.id === neu)?.offen;
    setBetrag(offen === undefined ? "" : formatDecimal(offen));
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
          <Field label="Rechnung" error={pruefung.error("rechnung")} hint={rechnungen?.length === 0 ? "Keine Rechnung ist offen." : undefined}>
            {(feld) => (
              <Select
                {...feld}
                value={wahl}
                onChange={waehle}
                options={[
                  { value: "", label: rechnungen ? "Rechnung wählen" : "Wird geladen …" },
                  ...(rechnungen ?? []).map((r) => ({ value: r.id, label: `${r.nummer} · ${r.kunde} · ${formatEuro(r.offen)}` })),
                ]}
              />
            )}
          </Field>
          <Field label="Bar bezahlt (€)" error={pruefung.error("betrag")}>
            {(feld) => (
              <input {...feld} type="text" inputMode="decimal" autoComplete="off" required value={betrag} onChange={(e) => setBetrag(e.target.value)} />
            )}
          </Field>
          {fehler && (
            <p className="banner banner-danger" role="alert">
              {fehler}
            </p>
          )}
        </fieldset>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Wird kassiert …" : "Kassieren"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
