import { currentMonth, isValidIban, KRANKENKASSEN_NAMEN, MINIJOB_ZENTRALE } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { formatMonthValue } from "../../lib/month-picker.ts";
import { useAction } from "../../lib/use-action.ts";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getKrankenkasse, saveKrankenkasseFn } from "../../server/functions/krankenkassen.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { type SatzFeld, satzLesen, type SatzTexte, satzTexte } from "./kassensatz.ts";
import { KassensatzFelder } from "./KassensatzFelder.tsx";

type Kasse = NonNullable<Awaited<ReturnType<typeof getKrankenkasse>>>;
export type KasseWerte = Pick<Kasse, "name" | "betriebsnummer" | "zahlungsart" | "mandatAm" | "iban" | "umlagekasse" | "notiz">;

export const NEUE_KASSE: KasseWerte = { name: "", betriebsnummer: "", zahlungsart: "ueberweisung", mandatAm: null, iban: "", umlagekasse: "", notiz: "" };

/** Name, Betriebsnummer und Zahlung einer Krankenkasse; beim Anlegen auch ihre ersten Sätze */
export function KasseForm({
  id,
  initial,
  ersteSaetze,
  onSaved,
}: {
  id: string | null;
  initial: KasseWerte;
  /** Vorbelegte Sätze einer neuen Kasse; bei einer bestehenden stehen sie in ihrer eigenen Karte */
  ersteSaetze?: SatzTexte;
  onSaved: (id: string) => Promise<void>;
}) {
  const speichern = useServerFn(saveKrankenkasseFn);
  const { busy, notice, run } = useAction();
  const namen = useId();
  const [w, setW] = useState(initial);
  const jetzt = currentMonth();
  const [t, setT] = useState(ersteSaetze ?? satzTexte(null, formatMonthValue(jetzt.year, 1)));
  // Die Sätze der Minijob-Zentrale stehen in den Jahreswerten
  const mitSaetzen = id === null && w.betriebsnummer.trim() !== MINIJOB_ZENTRALE.betriebsnummer;
  const saetze = satzLesen(t);
  const angaben: FieldErrors<"name" | "betriebsnummer" | "iban" | "mandatAm"> = {
    name: w.name.trim() ? null : "Trag den Namen der Krankenkasse ein.",
    betriebsnummer: /^\d{8}$/.test(w.betriebsnummer.trim()) ? null : "Trag die Betriebsnummer mit 8 Ziffern ein.",
    iban: w.iban.trim() === "" || isValidIban(w.iban) ? null : "Trag eine gültige IBAN ein, oder lass das Feld leer.",
    mandatAm: w.zahlungsart === "lastschrift" && !w.mandatAm ? "Wähle den Tag, an dem du das Mandat erteilt hast." : null,
  };
  const pruefung = useSubmitCheck<keyof typeof angaben | SatzFeld>({ ...(mitSaetzen ? saetze.fehler : {}), ...angaben } as never);
  const text = (key: "name" | "betriebsnummer" | "iban" | "umlagekasse" | "notiz") => ({
    value: w[key],
    onChange: (e: { target: { value: string } }) => setW({ ...w, [key]: e.target.value }),
  });

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      const kasse = { ...w, id, mandatAm: w.zahlungsart === "lastschrift" ? w.mandatAm : null };
      const r = await speichern({ data: { kasse, satz: mitSaetzen ? saetze.werte : null } });
      await onSaved(r.id);
    }, "Krankenkasse gespeichert.");
  }

  return (
    <form ref={pruefung.form} noValidate onSubmit={absenden} className="card form-card" aria-label="Krankenkasse">
      <div className="form-section">
        <div className="form-row cols-2">
          <Field label="Name" error={pruefung.error("name")}>
            {(control) => <input {...control} {...text("name")} list={namen} maxLength={100} autoComplete="off" />}
          </Field>
          <Field label="Betriebsnummer" hint="8 Ziffern, steht auf der Internetseite der Kasse für Arbeitgeber" error={pruefung.error("betriebsnummer")}>
            {(control) => <input {...control} {...text("betriebsnummer")} inputMode="numeric" className="mono" autoComplete="off" />}
          </Field>
        </div>
        <datalist id={namen}>
          {[MINIJOB_ZENTRALE.name, ...KRANKENKASSEN_NAMEN].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </div>
      {mitSaetzen && (
        <div className="form-section">
          <KassensatzFelder t={t} setT={setT} error={pruefung.error} />
        </div>
      )}
      <div className="form-section">
        <Optionsfelder
          label="Beiträge zahlen"
          options={[
            { value: "ueberweisung", label: "Selbst überweisen" },
            { value: "lastschrift", label: "Die Kasse bucht ab (SEPA-Mandat)" },
          ]}
          value={w.zahlungsart}
          onChange={(zahlungsart) => setW({ ...w, zahlungsart })}
        />
        <div className="form-row cols-2">
          {w.zahlungsart === "lastschrift" && (
            <Field label="Mandat erteilt am" error={pruefung.error("mandatAm")}>
              {(control) => <DatumFeld {...control} value={w.mandatAm ?? ""} onChange={(tag) => setW({ ...w, mandatAm: tag || null })} />}
            </Field>
          )}
          <Field label="IBAN der Kasse" hint="Für die Überweisung der Beiträge" error={pruefung.error("iban")}>
            {(control) => (
              <input {...control} {...text("iban")} className="mono uppercase" maxLength={42} autoComplete="off" autoCapitalize="off" spellCheck={false} />
            )}
          </Field>
          <Field label="Umlagekasse" hint="Nur wenn eine andere Stelle Umlagen und Erstattungen führt">
            {(control) => <input {...control} {...text("umlagekasse")} maxLength={100} autoComplete="off" />}
          </Field>
        </div>
        <Field label="Notiz">{(control) => <input {...control} {...text("notiz")} maxLength={500} autoComplete="off" />}</Field>
      </div>
      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {id ? "Speichern" : "Krankenkasse anlegen"}
        </button>
      </div>
    </form>
  );
}
