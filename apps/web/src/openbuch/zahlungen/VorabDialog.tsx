import {
  amountError,
  compactIban,
  formatDecimal,
  formatEuro,
  formatHundredths,
  gruppierteIban,
  ibanProblem,
  parseEuro,
  parsePercent,
  skontoOffer,
  UEBERWEISUNGSZWECK_MAX,
} from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { speichereVorabFn } from "../../server/functions/zahlungen.ts";
import type { VorabFormular } from "../../server/modules/zahlungen/index.ts";
import { bankZurIban } from "./art.ts";
import { useZielwarnung, Zweckfeld } from "./UeberweisungDialog.tsx";

const HERKUNFT: Record<NonNullable<VorabFormular["ibanHerkunft"]>, string> = {
  kontakt: "aus dem Kontakt",
  beleg: "am Beleg eingetragen",
  "e-rechnung": "aus der E-Rechnung",
  girocode: "aus dem GiroCode auf dem Beleg, vergleiche sie mit dem Beleg",
  ki: "vom Beleg gelesen, vergleiche sie mit dem Beleg",
};

const satzText = (basispunkte: number) => formatHundredths(basispunkte).replace(/,00$/, "");

/** Überweisung zu einem Beleg, der noch nicht gebucht ist; gebucht wird dabei nichts */
export function VorabDialog({ formular: f, onClose, onDone }: { formular: VorabFormular; onClose: () => void; onDone: (skonto: boolean) => Promise<unknown> }) {
  const speichern = useServerFn(speichereVorabFn);
  const { busy, notice, run } = useAction();
  const [empfaenger, setEmpfaenger] = useState(f.empfaenger);
  const [iban, setIban] = useState(ibanAnzeige(f.iban));
  const [betrag, setBetrag] = useState(f.betrag === null ? "" : formatDecimal(f.betrag));
  const [faellig, setFaellig] = useState(f.faellig ?? "");
  const [zweck, setZweck] = useState(f.zweck);
  const [prozent, setProzent] = useState(f.skonto ? satzText(f.skonto.percent) : "");
  const [tage, setTage] = useState(f.skonto ? String(f.skonto.days) : "");
  const [abziehen, setAbziehen] = useState(f.skonto !== null);
  const warnung = useZielwarnung({ iban, contactId: f.contactId ?? "", empfaenger });

  const cent = parseEuro(betrag);
  const satz = parsePercent(prozent);
  const frist = /^\d{1,3}$/.test(tage.trim()) ? Number(tage) : null;
  const mitSkonto = prozent.trim() !== "" || tage.trim() !== "";
  // Skonto gilt nur auf die ganze Rechnung
  const ganz = f.belegBetrag === null || cent === f.belegBetrag;
  const angebot =
    mitSkonto && satz && frist && cent && ganz && f.documentDate ? skontoOffer([{ percent: satz, days: frist }], f.documentDate, f.heute, cent) : null;
  const { form, error, check } = useSubmitCheck({
    empfaenger: empfaenger.trim() === "" ? "Gib den Empfänger ein." : null,
    iban: iban.trim() === "" ? "Gib die IBAN ein." : ibanProblem(iban),
    betrag:
      cent === null || cent <= 0
        ? amountError("einen Betrag über 0")
        : f.belegBetrag !== null && cent > f.belegBetrag
          ? `Der Beleg lautet auf ${formatEuro(f.belegBetrag)}. Ist mehr zu zahlen, berichtige ihn zuerst.`
          : null,
    zweck: zweck.length > UEBERWEISUNGSZWECK_MAX ? `Kürze den Verwendungszweck auf ${UEBERWEISUNGSZWECK_MAX} Zeichen.` : null,
    prozent: !mitSkonto || (satz !== null && satz > 0 && satz < 10_000) ? null : "Gib den Satz an, etwa 2.",
    tage: !mitSkonto || (frist !== null && frist >= 1 && frist <= 120) ? null : "Gib die Frist in Tagen an, 1 bis 120.",
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Der Dialog steht auf der Seite des Belegs; dessen Formular soll er nicht absenden
    event.preventDefault();
    event.stopPropagation();
    if (!check()) return;
    void run(async () => {
      await speichern({
        data: {
          ...{ documentId: f.documentId, empfaenger, iban, betrag: cent!, faellig: faellig || null, zweck },
          skonto: mitSkonto ? { percent: satz!, days: frist! } : null,
        },
      });
      await onDone(abziehen && angebot !== null);
    });
  }

  const titel = "Vor dem Buchen überweisen";
  const bank = bankZurIban(iban);
  const herkunft = f.ibanHerkunft && compactIban(iban) === f.iban ? HERKUNFT[f.ibanHerkunft] : "";
  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <Field label="Empfänger" error={error("empfaenger")}>
          {(control) => <input {...control} required maxLength={70} autoComplete="off" value={empfaenger} onChange={(e) => setEmpfaenger(e.target.value)} />}
        </Field>
        <Field label="IBAN" hint={[bank, herkunft].filter(Boolean).join(" · ") || undefined} error={error("iban")}>
          {(control) => (
            <IbanInput {...control} className="mono" required autoComplete="off" autoCapitalize="off" spellCheck={false} value={iban} onChange={setIban} />
          )}
        </Field>
        {f.ibanVomBeleg && compactIban(iban) !== f.ibanVomBeleg && (
          <p className="banner" style={{ margin: 0 }}>
            Auf dem Beleg steht eine andere IBAN: {gruppierteIban(f.ibanVomBeleg)}. Frag beim Lieferanten über einen bekannten Weg nach, welche gilt.
          </p>
        )}
        {warnung && (
          <p className="banner banner-danger" role="alert" style={{ margin: 0 }}>
            {warnung}
          </p>
        )}
        <div className="form-row cols-2">
          <Field label="Betrag in €" error={error("betrag")}>
            {(control) => (
              <input {...control} required inputMode="decimal" className="num" autoComplete="off" value={betrag} onChange={(e) => setBetrag(e.target.value)} />
            )}
          </Field>
          <Field label="Fällig am (optional)">{(control) => <DatumFeld {...control} value={faellig} onChange={setFaellig} />}</Field>
        </div>
        <Zweckfeld wert={zweck} onChange={setZweck} error={error("zweck")} />
        <div className="form-row cols-2">
          <Field label="Skonto in Prozent (optional)" error={error("prozent")}>
            {(control) => <input {...control} inputMode="decimal" autoComplete="off" value={prozent} onChange={(e) => setProzent(e.target.value)} />}
          </Field>
          <Field label="Innerhalb von Tagen" error={error("tage")}>
            {(control) => <input {...control} inputMode="numeric" autoComplete="off" value={tage} onChange={(e) => setTage(e.target.value)} />}
          </Field>
        </div>
        {angebot && (
          <label className="checkbox">
            <input type="checkbox" checked={abziehen} onChange={(e) => setAbziehen(e.target.checked)} />
            Skonto bis {formatDate(angebot.until)} abziehen: {formatEuro(cent! - angebot.amount)} statt {formatEuro(cent!)}
          </label>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          Buchst du den Beleg später, erkennt OpenBuch die Zahlung.
        </p>
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Weiter
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
