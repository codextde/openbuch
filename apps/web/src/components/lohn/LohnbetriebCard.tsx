import {
  amountError,
  formatDecimal,
  isValidIban,
  OERTLICHE_FEIERTAGE,
  type OertlicherFeiertag,
  parseEuro,
  TEILMONAT_METHODEN,
  URLAUBSVERFALL,
  UV_TRAEGER,
} from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { type FieldErrors, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { useAction } from "../../lib/use-action.ts";
import type { Lohnbetrieb } from "../../server/db/openbuch/lohn.ts";
import { getLohnbetrieb, saveLohnbetriebFn } from "../../server/functions/lohn.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FieldGroup } from "../FieldGroup.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";

/* Einstellungen › Lohn: Betriebsdaten, die Abrechnung, Meldungen und Erinnerung brauchen */

export function lohnbetriebFehler(
  w: Lohnbetrieb,
  tag: string,
  hoechstbetrag = "",
): FieldErrors<
  "betriebsnummer" | "erinnerungstag" | "uvBetriebsnummer" | "uvUnternehmensnummer" | "uvHoechstbetrag" | "finanzamtIban" | "pruefungAm" | "pruefungBis"
> {
  const zahl = Number(tag);
  return {
    betriebsnummer: /^(\d{8})?$/.test(w.betriebsnummer.trim()) ? null : "Trag die Betriebsnummer mit 8 Ziffern ein, oder lass das Feld leer.",
    uvBetriebsnummer: /^(\d{8})?$/.test(w.uvBetriebsnummer.trim()) ? null : "Trag die 8 Ziffern der Berufsgenossenschaft ein, oder lass das Feld leer.",
    uvUnternehmensnummer: /^(\d{15})?$/.test(w.uvUnternehmensnummer.trim()) ? null : "Trag die 15 Ziffern ein, oder lass das Feld leer.",
    uvHoechstbetrag: hoechstbetrag.trim() === "" || parseEuro(hoechstbetrag) ? null : amountError("das Höchstentgelt"),
    finanzamtIban: w.finanzamtIban.trim() === "" || isValidIban(w.finanzamtIban) ? null : "Prüfe die IBAN, oder lass das Feld leer.",
    pruefungAm: w.pruefungBis && !w.pruefungAm ? "Trag ein, wann die Prüfung zu Ende war." : null,
    pruefungBis: w.pruefungAm && !w.pruefungBis ? "Wähl den letzten geprüften Monat." : null,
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

function KirchePauschal({ w, setW }: { w: Lohnbetrieb; setW: (w: Lohnbetrieb) => void }) {
  return (
    <Field
      label="Kirchensteuer auf pauschale Lohnsteuer"
      hint="Vereinfacht gilt für alle, auch ohne Kirche, zum ermäßigten Satz deines Landes. Sonst brauchst du von jeder Person ohne Kirche eine Erklärung"
    >
      {(control) => (
        <Select
          {...control}
          value={w.kirchePauschal}
          onChange={(kirchePauschal) => setW({ ...w, kirchePauschal: kirchePauschal as Lohnbetrieb["kirchePauschal"] })}
          options={[
            { value: "nachweis", label: "nur für Mitglieder einer Kirche" },
            { value: "vereinfacht", label: "vereinfacht für alle" },
          ]}
        />
      )}
    </Field>
  );
}

function Formular({ initial, branchen }: { initial: Lohnbetrieb; branchen: Record<string, string> }) {
  const speichern = useServerFn(saveLohnbetriebFn);
  const { busy, notice, run } = useAction();
  const [w, setW] = useState(initial);
  const [tag, setTag] = useState(initial.erinnerungstag === null ? "" : String(initial.erinnerungstag));
  const [hoechst, setHoechst] = useState(initial.uvHoechstbetrag === null ? "" : formatDecimal(initial.uvHoechstbetrag));
  const pruefung = useSubmitCheck(lohnbetriebFehler(w, tag, hoechst));
  const text = (
    key: "betriebsnummer" | "lohnsteuernummer" | "ansprechpartner" | "telefon" | "uvBetriebsnummer" | "uvUnternehmensnummer" | "finanzamtIban",
  ) => ({
    value: w[key],
    onChange: (e: { target: { value: string } }) => setW({ ...w, [key]: e.target.value }),
  });

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({
        data: {
          ...w,
          branche: w.branche as never,
          erinnerungstag: tag.trim() === "" ? null : Number(tag),
          uvHoechstbetrag: hoechst.trim() ? parseEuro(hoechst) : null,
        },
      });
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
          <KirchePauschal w={w} setW={setW} />
        </div>
      </div>
      <fieldset className="form-section lohn-uv">
        <legend>Krankheit, Urlaub und Feiertage</legend>
        <p className="small muted">Für Krankmeldungen, Urlaubskonto und den Lohn für Feiertage beim Stundenlohn.</p>
        <Field label="Attest nötig ab" hint="Nach dem Gesetz ab dem vierten Kalendertag; früher, wenn es im Arbeitsvertrag steht (§ 5 Abs. 1 EFZG)">
          {(control) => (
            <Select
              {...control}
              value={String(w.attestAbTag)}
              onChange={(tag) => setW({ ...w, attestAbTag: Number(tag) })}
              options={[1, 2, 3, 4].map((tag) => ({ value: String(tag), label: `dem ${tag}. Tag` }))}
            />
          )}
        </Field>
        <Field label="Resturlaub verfällt" hint="Nur wenn du die Person im selben Jahr darauf hingewiesen hast; bei langer Krankheit später">
          {(control) => (
            <Select
              {...control}
              value={w.urlaubsverfall}
              onChange={(urlaubsverfall) => setW({ ...w, urlaubsverfall: urlaubsverfall as Lohnbetrieb["urlaubsverfall"] })}
              options={Object.entries(URLAUBSVERFALL).map(([value, { label }]) => ({ value, label }))}
            />
          )}
        </Field>
        <FieldGroup label="Feiertage deiner Gemeinde, die nicht im ganzen Land gelten">
          <div className="stack" style={{ gap: 8 }}>
            {(Object.keys(OERTLICHE_FEIERTAGE) as OertlicherFeiertag[]).map((key) => (
              <label key={key} className="checkbox">
                <input
                  type="checkbox"
                  checked={w.oertlicheFeiertage.includes(key)}
                  onChange={(e) => setW({ ...w, oertlicheFeiertage: [...w.oertlicheFeiertage.filter((k) => k !== key), ...(e.target.checked ? [key] : [])] })}
                />
                {OERTLICHE_FEIERTAGE[key].label}
              </label>
            ))}
          </div>
        </FieldGroup>
      </fieldset>
      <fieldset className="form-section lohn-uv">
        <legend>Unfallversicherung</legend>
        <p className="small muted">
          Für Lohnnachweis und UV-Jahresmeldungen bis zum 16. Februar. Alles steht im Bescheid der Berufsgenossenschaft; ihre Gefahrtarifstellen trägst du unter{" "}
          <Link to="/lohn/unfallversicherung">Lohn › Unfallversicherung</Link> ein.
        </p>
        <div className="form-row cols-2">
          <Field
            label="Betriebsnummer der Berufsgenossenschaft"
            hint={UV_TRAEGER[w.uvBetriebsnummer.trim()]?.name ?? "Such nach dem Namen, oder trag die 8 Ziffern ein"}
            error={pruefung.error("uvBetriebsnummer")}
          >
            {(control) => <input {...control} {...text("uvBetriebsnummer")} list="uv-traeger" className="mono" autoComplete="off" />}
          </Field>
          <datalist id="uv-traeger">
            {Object.entries(UV_TRAEGER).map(([nummer, t]) => (
              <option key={nummer} value={nummer}>
                {t.name}
              </option>
            ))}
          </datalist>
          <Field label="Unternehmensnummer" hint="15 Ziffern, löst die Mitgliedsnummer ab" error={pruefung.error("uvUnternehmensnummer")}>
            {(control) => <input {...control} {...text("uvUnternehmensnummer")} inputMode="numeric" className="mono" autoComplete="off" />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field
            label="Höchstentgelt je Person und Jahr in Euro"
            hint="Nur nötig, wenn OpenBuch den Träger oder das Jahr nicht kennt; laut Satzung"
            error={pruefung.error("uvHoechstbetrag")}
          >
            {(control) => <input {...control} value={hoechst} onChange={(e) => setHoechst(e.target.value)} inputMode="decimal" autoComplete="off" />}
          </Field>
        </div>
      </fieldset>
      <fieldset className="form-section lohn-uv">
        <legend>Betriebsprüfung der Rentenversicherung</legend>
        <p className="small muted">
          Danach richtet sich, wie lange Unterlagen in der Personalakte bleiben: bis zum Ende des Jahres nach der Prüfung (§ 28f Abs. 1 SGB IV).
        </p>
        <div className="form-row cols-2">
          <Field label="Letzte Prüfung beendet am" error={pruefung.error("pruefungAm")}>
            {(control) => <DatumFeld {...control} value={w.pruefungAm ?? ""} onChange={(tag) => setW({ ...w, pruefungAm: tag || null })} />}
          </Field>
          <Field label="Geprüft bis einschließlich" hint="Letzter Monat des Prüfzeitraums, steht im Bescheid" error={pruefung.error("pruefungBis")}>
            {(control) => <MonthPicker {...control} value={w.pruefungBis} onChange={(pruefungBis) => setW({ ...w, pruefungBis })} leeren="Keine Prüfung" />}
          </Field>
        </div>
      </fieldset>
      <fieldset className="form-section lohn-uv">
        <legend>Lohnsteuer zahlen</legend>
        <p className="small muted">Für den Betrag aus der Lohnsteuer-Anmeldung, fällig am 10. nach dem Anmeldungszeitraum.</p>
        <Field label="IBAN des Finanzamts" hint="Steht auf Bescheiden und auf der Seite deines Finanzamts" error={pruefung.error("finanzamtIban")}>
          {(control) => <input {...control} {...text("finanzamtIban")} className="mono" autoComplete="off" autoCapitalize="off" spellCheck={false} />}
        </Field>
        <label className="checkbox">
          <input type="checkbox" checked={w.finanzamtLastschrift} onChange={(e) => setW({ ...w, finanzamtLastschrift: e.target.checked })} />
          Das Finanzamt bucht die Lohnsteuer per Lastschrift ab
        </label>
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
