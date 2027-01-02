import { formatDecimal, formatEuro, germanDay, parseEuro } from "@haben/core";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import type { Karte } from "./texte.ts";
import type { KartenAntworten } from "./use-karten-antwort.ts";

/** Ein Betrag, zu dem der Anbieter keine Buchung nennt: vorbelegt ist, was fehlt */
function FehlenderBetrag({ differenz, antworten, onClose }: { differenz: number; antworten: KartenAntworten; onClose: () => void }) {
  const { busy, notice, trageEin } = antworten;
  const [id] = useState(() => crypto.randomUUID());
  const [tag, setTag] = useState(() => germanDay(new Date()));
  const [text, setText] = useState("");
  const [betrag, setBetrag] = useState(formatDecimal(differenz));
  const { form, error, check } = useSubmitCheck({
    tag: tag ? null : "Wähle den Tag.",
    text: text.trim() ? null : "Was war es? Das steht dann am Umsatz.",
    betrag: parseEuro(betrag) ? null : "Betrag wie -12,50 eintragen.",
  });
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (check()) void trageEin({ id, tag, text: text.trim(), betrag: parseEuro(betrag)! }).then((gut) => gut && onClose());
  }
  return (
    <FormDialog open title="Betrag von Hand eintragen" gesperrt={busy} onClose={onClose}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label="Betrag von Hand eintragen">
        <p>Der Umsatz kommt ins Konto und trägt den Zusatz „von Hand eingetragen“.</p>
        <Field label="Was war es?" error={error("text")}>
          {(control) => <input {...control} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <div className="form-row cols-2">
          <Field label="Tag" error={error("tag")}>
            {(control) => <DatumFeld {...control} value={tag} onChange={setTag} />}
          </Field>
          <Field label="Betrag (€)" error={error("betrag")} hint="Mit Minus ging Geld hinaus">
            {(control) => <input {...control} className="num" inputMode="text" value={betrag} onChange={(e) => setBetrag(e.target.value)} />}
          </Field>
        </div>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Ruft ab …" : "Eintragen"}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Steht so lange da, bis OpenBuch auf das Guthaben des Anbieters kommt */
export function KartenDifferenz({
  karte,
  differenz,
  anbieter,
  darf,
  antworten,
  onEntscheidungen,
}: {
  karte: Karte;
  differenz: number;
  anbieter: string;
  darf: boolean;
  antworten: KartenAntworten;
  onEntscheidungen: (() => void) | undefined;
}) {
  const [eintragen, setEintragen] = useState(false);
  return (
    <div className="banner banner-warn stack" style={{ gap: 8 }} role="group" aria-label={`${anbieter}: Differenz zum Guthaben`}>
      <p style={{ margin: 0 }}>
        <strong>
          {anbieter} nennt {formatEuro(karte.guthaben!.betrag)}
          {karte.inOpenBuch !== null && `, OpenBuch kommt auf ${formatEuro(karte.inOpenBuch)}`}.
        </strong>{" "}
        {formatEuro(Math.abs(differenz))} Differenz erklärt keine Buchung. Jeder Abruf prüft das wieder.
      </p>
      <p style={{ margin: 0 }}>
        {karte.anfangFehlt &&
          "Vor dem Abruf standen schon andere Umsätze im Konto, deshalb errechnet OpenBuch keinen Anfangsbestand. Trag ihn zuerst am Konto unter „Name und Zweck“ ein. "}
        {karte.anfangVonHand && "Der Anfangsbestand am Konto stammt nicht aus dem Abruf; prüfe ihn zuerst. "}
        {karte.entschieden.length > 0 && "Sieh deine Entscheidungen durch. "}
        Nennt {anbieter} eine Buchung nicht, trage ihren Betrag ein.
      </p>
      {darf && (
        <div className="actions" style={{ justifyContent: "flex-start" }}>
          {karte.entschieden.length > 0 && onEntscheidungen && (
            <button type="button" className="btn" onClick={onEntscheidungen}>
              Entscheidungen ansehen …
            </button>
          )}
          <button type="button" className="btn" onClick={() => setEintragen(true)}>
            Betrag eintragen …
          </button>
        </div>
      )}
      {eintragen && <FehlenderBetrag differenz={differenz} antworten={antworten} onClose={() => setEintragen(false)} />}
    </div>
  );
}
