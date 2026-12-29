import { TEILMONAT_METHODEN } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useAction } from "../../lib/use-action.ts";
import type { Lohnbetrieb } from "../../server/db/openbuch/lohn.ts";
import { getLohnbetrieb, saveLohnbetriebFn } from "../../server/functions/lohn.ts";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";

/* Einstellungen › Lohn: Betriebsdaten, die Abrechnung, Meldungen und Erinnerung brauchen */

export function lohnbetriebFehler(w: Lohnbetrieb, tag: string): FieldErrors<"betriebsnummer" | "erinnerungstag"> {
  const zahl = Number(tag);
  return {
    betriebsnummer: /^(\d{8})?$/.test(w.betriebsnummer.trim()) ? null : "Trag die Betriebsnummer mit 8 Ziffern ein, oder lass das Feld leer.",
    erinnerungstag:
      tag.trim() === "" || (/^\d{1,2}$/.test(tag.trim()) && zahl >= 1 && zahl <= 28) ? null : "Trag einen Tag von 1 bis 28 ein, oder lass das Feld leer.",
  };
}

export function LohnbetriebCard() {
  const laden = useServerFn(getLohnbetrieb);
  const [stand, setStand] = useState<Awaited<ReturnType<typeof getLohnbetrieb>> | null>(null);
  const [fehler, setFehler] = useState(false);
  useEffect(() => {
    void laden().then(setStand, () => setFehler(true));
  }, [laden]);
  if (fehler) return <NoticeBanner notice={{ tone: "danger", text: "Die Angaben ließen sich nicht laden. Lade die Seite neu." }} />;
  return stand && <Formular initial={stand.werte} branchen={stand.branchen} />;
}

function Formular({ initial, branchen }: { initial: Lohnbetrieb; branchen: Record<string, string> }) {
  const speichern = useServerFn(saveLohnbetriebFn);
  const { busy, notice, run } = useAction();
  const [w, setW] = useState(initial);
  const [tag, setTag] = useState(initial.erinnerungstag === null ? "" : String(initial.erinnerungstag));
  const pruefung = useSubmitCheck(lohnbetriebFehler(w, tag));
  const text = (key: "betriebsnummer" | "lohnsteuernummer" | "ansprechpartner" | "telefon") => ({
    value: w[key],
    onChange: (e: { target: { value: string } }) => setW({ ...w, [key]: e.target.value }),
  });

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { ...w, branche: w.branche as never, erinnerungstag: tag.trim() === "" ? null : Number(tag) } });
    }, "Angaben zum Lohn gespeichert.");
  }

  return (
    <form ref={pruefung.form} noValidate onSubmit={absenden} className="card form-card" aria-labelledby="lohnbetrieb-heading">
      <div className="form-card-head">
        <h2 id="lohnbetrieb-heading" style={{ margin: 0 }}>
          Lohn
        </h2>
        <p className="muted small">Angaben zum Betrieb für Abrechnung und Meldungen. Mitarbeiter legst du unter Personal › Lohn an.</p>
      </div>
      <div className="form-section">
        <div className="form-row cols-2">
          <Field
            label="Betriebsnummer"
            hint="8 Ziffern, vergibt der Betriebsnummern-Service der Bundesagentur für Arbeit"
            error={pruefung.error("betriebsnummer")}
          >
            {(control) => <input {...control} {...text("betriebsnummer")} inputMode="numeric" className="mono" autoComplete="off" />}
          </Field>
          <Field label="Eigene Steuernummer für die Lohnsteuer" hint="Nur wenn das Finanzamt der Betriebsstätte eine andere vergeben hat">
            {(control) => (
              <input {...control} {...text("lohnsteuernummer")} className="mono" maxLength={20} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            )}
          </Field>
        </div>
        <Field
          label="Wirtschaftszweig"
          hint="In den genannten Branchen meldest du neue Beschäftigte sofort, vor der ersten Arbeitsstunde (§ 28a Abs. 4 SGB IV)"
        >
          {(control) => (
            <Select
              {...control}
              value={w.branche}
              onChange={(branche) => setW({ ...w, branche })}
              options={[
                { value: "", label: "Noch nicht angegeben" },
                { value: "keiner", label: "Keiner der folgenden" },
                ...Object.entries(branchen).map(([value, label]) => ({ value, label })),
              ]}
            />
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label="Ansprechpartner für den Lohn">
            {(control) => <input {...control} {...text("ansprechpartner")} maxLength={100} autoComplete="off" />}
          </Field>
          <Field label="Telefon">{(control) => <input {...control} {...text("telefon")} type="tel" maxLength={40} autoComplete="off" />}</Field>
        </div>
        <div className="form-row cols-2">
          <Field
            label="Lohn abrechnen bis zum"
            hint="Tag im Monat von 1 bis 28. Er steht dann unter Fristen und in den Erinnerungen per E-Mail"
            error={pruefung.error("erinnerungstag")}
          >
            {(control) => <input {...control} value={tag} onChange={(e) => setTag(e.target.value)} inputMode="numeric" autoComplete="off" />}
          </Field>
          <Field label="Teilmonat" hint="So kürzt OpenBuch das Gehalt bei Eintritt oder Austritt im Monat. Maßgeblich ist, was im Vertrag oder Tarif steht">
            {(control) => (
              <Select
                {...control}
                value={w.teilmonat}
                onChange={(teilmonat) => setW({ ...w, teilmonat: teilmonat as Lohnbetrieb["teilmonat"] })}
                options={Object.entries(TEILMONAT_METHODEN).map(([value, label]) => ({ value, label }))}
              />
            )}
          </Field>
        </div>
      </div>
      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
