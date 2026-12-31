import { amountError, compactIban, formatDecimal, formatEuro, formatHundredths, formatPercent, isValidIban, parseEuro, parsePercent } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../../components/DatumFeld.tsx";
import { Field } from "../../../components/Field.tsx";
import { FormDialog } from "../../../components/FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../../../components/IbanInput.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { Status } from "../../../components/Status.tsx";
import { formatDate } from "../../../lib/format.ts";
import { useAction } from "../../../lib/use-action.ts";
import { useSubmitCheck } from "../../../lib/use-submit-check.ts";
import { IbanVorschlag } from "../../../openbuch/belege/IbanVorschlag.tsx";
import { getSkontoVorschlag, setzeZahlungsangabenFn } from "../../../server/functions/beleg-zahlung.ts";
import type { Detail } from "./-beleg-vorschau.tsx";

/* Abbuchung, IBAN und Skonto am Beleg; gebucht wird daraus nichts, deshalb geht es auch am gebuchten Beleg */

type Zahlungsweg = NonNullable<Detail["zahlungsweg"]>;

/** 200 → „2“, 250 → „2,50“ */
const satzText = (basispunkte: number) => formatHundredths(basispunkte).replace(/,00$/, "");

/** Was schon eingetragen ist, in einer Zeile, und der Weg zum Dialog */
export function ZahlungsangabenZeile({ documentId, weg, inhaber }: { documentId: string; weg: Zahlungsweg; inhaber: boolean }) {
  const [offen, setOffen] = useState(false);
  const { abbuchung, abbuchungAm, mandat, skonto } = weg.angaben;
  const teile = [
    abbuchung && [`Wird abgebucht${abbuchungAm ? ` am ${formatDate(abbuchungAm)}` : ""}`, mandat && `Mandat ${mandat}`].filter(Boolean).join(", "),
    skonto && !weg.skonto && `${formatPercent(skonto.percent)} Skonto in ${skonto.days} ${skonto.days === 1 ? "Tag" : "Tagen"}`,
  ].filter(Boolean);
  return (
    <div className="zahlungsangaben small">
      {weg.abbuchungFehlt && (
        <Status tone="warn">Die Abbuchung vom {formatDate(weg.angaben.abbuchungAm!)} ist noch nicht da. Prüfe, ob das Mandat noch gilt.</Status>
      )}
      {weg.skonto && !abbuchung && (
        <span>
          Zahlen bis {formatDate(weg.skonto.until)} spart {formatEuro(weg.skonto.amount)} ({formatPercent(weg.skonto.percent)} Skonto)
        </span>
      )}
      {teile.length > 0 && <span>{teile.join(" · ")}</span>}
      {inhaber && (
        <button type="button" className="link-button" onClick={() => setOffen(true)}>
          {teile.length > 0 || weg.skonto ? "Zahlungsangaben ändern" : "Skonto, IBAN oder Abbuchung eintragen"}
        </button>
      )}
      {offen && <ZahlungsangabenDialog documentId={documentId} weg={weg} onClose={() => setOffen(false)} />}
    </div>
  );
}

/** `iban`: aus der Vorschau des Belegs übernommen, gespeichert wird sie erst hier */
export function ZahlungsangabenDialog({
  documentId,
  weg: { angaben },
  iban: ausVorschau,
  onClose,
}: {
  documentId: string;
  weg: Zahlungsweg;
  iban?: string;
  onClose: () => void;
}) {
  const speichern = useServerFn(setzeZahlungsangabenFn);
  const router = useRouter();
  const { busy, notice, run } = useAction();
  const [abbuchung, setAbbuchung] = useState(angaben.abbuchung);
  const [abbuchungAm, setAbbuchungAm] = useState(angaben.abbuchungAm ?? "");
  const [mandat, setMandat] = useState(angaben.mandat);
  const [iban, setIban] = useState(ibanAnzeige(ausVorschau ?? angaben.iban));
  const [prozent, setProzent] = useState(angaben.skonto ? satzText(angaben.skonto.percent) : "");
  const [tage, setTage] = useState(angaben.skonto ? String(angaben.skonto.days) : "");
  const [basis, setBasis] = useState(angaben.skonto?.base ? formatDecimal(angaben.skonto.base) : "");
  const vorschlag = useSkontoVorschlag(documentId, angaben.skonto === null);

  const satz = parsePercent(prozent);
  const frist = /^\d{1,3}$/.test(tage.trim()) ? Number(tage) : null;
  const grundwert = parseEuro(basis);
  const mitSkonto = prozent.trim() !== "" || tage.trim() !== "";
  const { form, error, check } = useSubmitCheck({
    iban: iban.trim() === "" || isValidIban(compactIban(iban)) ? null : "Die Prüfziffer stimmt nicht. Vergleiche die IBAN mit dem Beleg.",
    prozent: !mitSkonto || (satz !== null && satz > 0 && satz < 10_000) ? null : "Gib den Satz an, etwa 2.",
    tage: !mitSkonto || (frist !== null && frist >= 1 && frist <= 120) ? null : "Gib die Frist in Tagen an, 1 bis 120.",
    basis: basis.trim() === "" || (grundwert !== null && grundwert > 0) ? null : amountError("den Betrag", 100_00, { optional: true }),
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    // Der Dialog steht im Formular des Belegs; dessen Speichern soll er nicht auslösen
    event.preventDefault();
    event.stopPropagation();
    if (!check()) return;
    void run(async () => {
      await speichern({
        data: {
          documentId,
          abbuchung,
          abbuchungAm: abbuchungAm || null,
          mandat,
          iban,
          skonto: mitSkonto && satz && frist ? { percent: satz, days: frist, base: grundwert } : null,
        },
      });
      await router.invalidate();
    }).then((gut) => gut && onClose());
  }

  return (
    <FormDialog open title="Zahlungsangaben" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} noValidate>
        <label className="checkbox">
          <input type="checkbox" checked={abbuchung} onChange={(e) => setAbbuchung(e.target.checked)} />
          Der Lieferant bucht ab
        </label>
        {abbuchung ? (
          <>
            <p className="small muted" style={{ margin: 0 }}>
              Der Beleg bleibt offen, bis die Abbuchung im Bankabgleich zugeordnet ist. Unter Überweisungen steht er nicht, damit du ihn nicht doppelt bezahlst.
            </p>
            <div className="form-row">
              <Field label="Abbuchung am (optional)">{(control) => <DatumFeld {...control} value={abbuchungAm} onChange={setAbbuchungAm} />}</Field>
              <Field label="Mandatsreferenz (optional)">
                {(control) => <input {...control} maxLength={35} value={mandat} onChange={(e) => setMandat(e.target.value)} />}
              </Field>
            </div>
          </>
        ) : (
          <Field
            label="IBAN des Lieferanten (optional)"
            error={error("iban")}
            hint="Nur für diesen Beleg. Kennt der Kontakt eine andere, fragt OpenBuch nach, bevor Geld dorthin geht."
          >
            {(control) => <IbanInput {...control} value={iban} onChange={setIban} autoCapitalize="off" spellCheck={false} />}
          </Field>
        )}
        {!abbuchung && <IbanVorschlag documentId={documentId} iban={iban} onWaehlen={setIban} />}
        <div className="form-row">
          <Field label="Skonto in Prozent (optional)" error={error("prozent")}>
            {(control) => <input {...control} inputMode="decimal" value={prozent} onChange={(e) => setProzent(e.target.value)} />}
          </Field>
          <Field label="Innerhalb von Tagen" error={error("tage")}>
            {(control) => <input {...control} inputMode="numeric" value={tage} onChange={(e) => setTage(e.target.value)} />}
          </Field>
        </div>
        {vorschlag && !mitSkonto && (
          <p className="small muted" style={{ margin: 0 }}>
            Auf dem Beleg steht {formatPercent(vorschlag.percent)} Skonto in {vorschlag.days} Tagen,{" "}
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setProzent(satzText(vorschlag.percent));
                setTage(String(vorschlag.days));
              }}
            >
              übernehmen
            </button>
          </p>
        )}
        {mitSkonto && (
          <Field
            label="Nur auf diesen Betrag (optional)"
            error={error("basis")}
            hint="Brutto, wenn das Skonto nicht für den ganzen Beleg gilt, etwa ohne Fracht."
          >
            {(control) => <input {...control} inputMode="decimal" value={basis} onChange={(e) => setBasis(e.target.value)} />}
          </Field>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

/** Skonto aus dem Text des Belegs, erst beim Öffnen gelesen; ein Lesefehler lässt den Vorschlag nur weg */
function useSkontoVorschlag(documentId: string, gesucht: boolean) {
  const laden = useServerFn(getSkontoVorschlag);
  const [vorschlag, setVorschlag] = useState<Awaited<ReturnType<typeof getSkontoVorschlag>>>(null);
  useEffect(() => {
    if (!gesucht) return;
    const lauf = { gilt: true };
    void laden({ data: documentId })
      .then((v) => lauf.gilt && setVorschlag(v))
      .catch(() => {});
    return () => {
      lauf.gilt = false;
    };
  }, [laden, documentId, gesucht]);
  return vorschlag;
}
