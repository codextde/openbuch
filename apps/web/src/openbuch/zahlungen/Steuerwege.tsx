import { amountError, compactIban, formatDecimal, formatEuro, ibanProblem, isEwrIban, parseEuro, STEUERARTEN } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { ibanAnzeige, IbanInput } from "../../components/IbanInput.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { speichereSteuerwegFn } from "../../server/functions/zahlungen.ts";
import type { SteuerwegZeile } from "../../server/modules/zahlungen/index.ts";

const stand = (s: SteuerwegZeile): string => {
  if (!s.ueberweisung) return "Lastschrift";
  const summe = s.betrag + s.soli + s.kist;
  return `Überweisung für alles, was ab ${formatDate(s.ab)} fällig wird${s.steuer !== "ust" && summe > 0 ? `, ${formatEuro(summe)} je Termin` : ""}`;
};

/** Zahlungsweg je Steuer: Lastschrift des Finanzamts oder eigene Überweisung */
export function Steuerwege({ steuern }: { steuern: SteuerwegZeile[] }) {
  const router = useRouter();
  const { notice, setNotice } = useAction();
  const [offen, setOffen] = useState<SteuerwegZeile | null>(null);
  return (
    <section className="card" aria-label="Steuern bezahlen">
      <h2 style={{ margin: 0, fontSize: 16 }}>Steuern bezahlen</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Hat das Finanzamt oder die Gemeinde kein Lastschriftmandat von dir, stelle die Steuer auf Überweisung. Dann steht sie unter „Vorbereitet“, sobald die
        Voranmeldung gesendet ist bzw. ein Termin der Vorauszahlung näher rückt.
      </p>
      <div className="table">
        {steuern.map((s) => (
          <div key={s.steuer} className="table-row zahlung-steuer-cols">
            <div>{STEUERARTEN[s.steuer]}</div>
            <div className="small muted">{stand(s)}</div>
            <button type="button" className="btn btn-sm" onClick={() => setOffen(s)} aria-label={`Zahlungsweg ${STEUERARTEN[s.steuer]} ändern`}>
              Ändern
            </button>
          </div>
        ))}
      </div>
      <NoticeBanner notice={notice} />
      {offen && (
        <SteuerwegDialog
          zeile={offen}
          onClose={() => setOffen(null)}
          onDone={async () => {
            await router.invalidate({ sync: true });
            setOffen(null);
            setNotice({ tone: "ok", text: `${STEUERARTEN[offen.steuer]}: gespeichert.` });
          }}
        />
      )}
    </section>
  );
}

type Eingabe = Record<"ab" | "empfaenger" | "iban" | "kennung" | "betrag" | "soli" | "kist", string> & { ueberweisung: boolean };

const cent = (text: string): number | null => (text.trim() === "" ? 0 : parseEuro(text));
const betragText = (cents: number) => (cents === 0 ? "" : formatDecimal(cents));

/** Fehler je Feld, dieselben Regeln wie `steuerwegSchema` am Server; bei Lastschrift zählt keine Angabe */
function fehler(e: Eingabe): Record<Exclude<keyof Eingabe, "ueberweisung">, string | null> {
  const betrag = (text: string) => ((cent(text) ?? -1) < 0 ? amountError("den Betrag", 100_000, { optional: true }) : null);
  if (!e.ueberweisung) return { ab: null, empfaenger: null, iban: null, kennung: null, betrag: null, soli: null, kist: null };
  return {
    ab: e.ab ? null : "Gib das Datum an.",
    empfaenger: e.empfaenger.trim() ? null : "Gib an, an wen du überweist.",
    iban: !e.iban.trim()
      ? "Gib die IBAN ein; sie steht auf jedem Bescheid."
      : (ibanProblem(e.iban) ?? (isEwrIban(compactIban(e.iban)) ? null : "Das ist kein Konto im EWR.")),
    kennung: e.kennung.trim() ? null : "Ohne diese Nummer ordnet niemand die Zahlung zu.",
    betrag: betrag(e.betrag),
    soli: betrag(e.soli),
    kist: betrag(e.kist),
  };
}

function SteuerwegDialog({ zeile, onClose, onDone }: { zeile: SteuerwegZeile; onClose: () => void; onDone: () => Promise<unknown> }) {
  const speichern = useServerFn(speichereSteuerwegFn);
  const { busy, notice, run } = useAction();
  const [e, setE] = useState<Eingabe>({
    ueberweisung: zeile.ueberweisung,
    ab: zeile.ab,
    empfaenger: zeile.empfaenger,
    iban: ibanAnzeige(zeile.iban),
    kennung: zeile.kennung,
    betrag: betragText(zeile.betrag),
    soli: betragText(zeile.soli),
    kist: betragText(zeile.kist),
  });
  const { form, error, check } = useSubmitCheck(fehler(e));
  const setze = (teil: Partial<Eingabe>) => setE({ ...e, ...teil });
  const gemeinde = zeile.steuer === "gewst";
  const titel = `${STEUERARTEN[zeile.steuer]} bezahlen`;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({
        data: { ...e, steuer: zeile.steuer, betrag: cent(e.betrag) ?? 0, soli: cent(e.soli) ?? 0, kist: cent(e.kist) ?? 0 },
      });
      await onDone();
    });
  }

  return (
    <FormDialog open title={titel} onClose={onClose} gesperrt={busy}>
      <form ref={form} noValidate onSubmit={onSubmit} aria-label={titel}>
        <Optionsfelder
          label="Zahlungsweg"
          value={e.ueberweisung ? "ueberweisung" : "lastschrift"}
          onChange={(weg) => setze({ ueberweisung: weg === "ueberweisung" })}
          options={[
            { value: "lastschrift", label: gemeinde ? "Die Gemeinde zieht ein" : "Das Finanzamt zieht ein" },
            { value: "ueberweisung", label: "Ich überweise selbst" },
          ]}
        />
        {e.ueberweisung && <Ueberweisungsfelder e={e} setze={setze} error={error} steuer={zeile.steuer} />}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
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

function Ueberweisungsfelder({
  e,
  setze,
  error,
  steuer,
}: {
  e: Eingabe;
  setze: (teil: Partial<Eingabe>) => void;
  error: (feld: Exclude<keyof Eingabe, "ueberweisung">) => string | undefined;
  steuer: SteuerwegZeile["steuer"];
}) {
  const gemeinde = steuer === "gewst";
  const text = (feld: "empfaenger" | "kennung", max: number) => ({ maxLength: max, value: e[feld], autoComplete: "off" });
  const betrag = (feld: "betrag" | "soli" | "kist", label: string) => (
    <Field label={label} error={error(feld)}>
      {(control) => (
        <input {...control} inputMode="decimal" className="num" autoComplete="off" value={e[feld]} onChange={(x) => setze({ [feld]: x.target.value })} />
      )}
    </Field>
  );
  return (
    <>
      <Field label={gemeinde ? "Gemeinde" : "Finanzamt"} error={error("empfaenger")}>
        {(control) => <input {...control} {...text("empfaenger", 70)} onChange={(x) => setze({ empfaenger: x.target.value })} />}
      </Field>
      <Field label="IBAN" error={error("iban")} hint="Steht auf dem Bescheid, meist auf der Rückseite oder am Seitenfuß">
        {(control) => <IbanInput {...control} autoCapitalize="off" spellCheck={false} value={e.iban} onChange={(iban) => setze({ iban })} />}
      </Field>
      <div className="form-row cols-2">
        <Field label={gemeinde ? "Kassenzeichen" : "Steuernummer"} error={error("kennung")} hint="Steht am Anfang des Verwendungszwecks">
          {(control) => <input {...control} {...text("kennung", 40)} onChange={(x) => setze({ kennung: x.target.value })} />}
        </Field>
        <Field label="Gilt für alles, was fällig wird ab" error={error("ab")}>
          {(control) => <DatumFeld {...control} value={e.ab} required onChange={(ab) => setze({ ab })} />}
        </Field>
      </div>
      {steuer !== "ust" && (
        <>
          <div className="form-row cols-2">
            {betrag("betrag", "Vorauszahlung je Termin in €")}
            {!gemeinde && betrag("soli", "Solidaritätszuschlag in €")}
          </div>
          {steuer === "est" && <div className="form-row cols-2">{betrag("kist", "Kirchensteuer in €")}</div>}
          <p className="small muted" style={{ margin: 0 }}>
            Beträge laut Vorauszahlungsbescheid. Ohne Betrag bereitet OpenBuch nichts vor. Termine:{" "}
            {gemeinde ? "15. Februar, Mai, August und November (§ 19 GewStG)" : "10. März, Juni, September und Dezember (§ 37 EStG)"}.
          </p>
        </>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Als Ausführungstag schlägt OpenBuch den Bankarbeitstag vor der Fälligkeit vor. Entrichtet ist die Steuer erst mit der Gutschrift (§ 224 Abs. 2 AO).
      </p>
    </>
  );
}
