import { currentYear, formatEuro, formatHundredths, germanDay, kalenderjahr, svBeschaeftigtJahr } from "@haben/core";
import { type ReactNode, useId, useState } from "react";
import type { Kind, LohnZusatz, PersonAngaben } from "../../server/db/openbuch/lohn.ts";
import { AddButton } from "../AddButton.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FieldGroup } from "../FieldGroup.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";
import { Icon } from "../Icon.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import { Select } from "../Select.tsx";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { mehrfachJetzt } from "./Sonderfaelle.tsx";
import { abgeleiteteSchluessel, eigeneSchluessel, einordnung, LEERE_ANGABEN, NEUES_KIND, wochenstunden, WOCHENTAGE } from "./mitarbeiter-zusatz.ts";

/*
 * Felder im Mitarbeiterformular zu den Lohndaten, die es in Habens Tabelle nicht gibt: Kinder mit Geburtsdatum, Arbeitszeit,
 * Freibetrag, private Krankenversicherung und die abgeleiteten Schlüssel. MitarbeiterAbschnitte setzt sie in seine Abschnitte.
 */

/** Jahr, dessen Grenzen das Formular nennt: das laufende, bei späterem Eintritt dessen Jahr, soweit Werte vorliegen */
function wertejahr(eintritt: string): number {
  const jahr = eintritt ? Math.max(currentYear(), kalenderjahr(eintritt)) : currentYear();
  return svBeschaeftigtJahr(jahr) ? jahr : currentYear();
}

/** Beträge, wie sie gerade im Formular stehen, auch wenn sie noch nicht gespeichert sind */
const betraegeJetzt = (props: AbschnittProps) => ({ ...props.w, ...props.gelesen });

/** Sonderzahlungen im Jahr und was das regelmäßige Entgelt bedeutet: Minijob, Übergangsbereich oder darüber */
export function Entgelt(props: AbschnittProps) {
  const { w, set, text, error } = props;
  if (w.art === "ggf") return null;
  const lage = einordnung(betraegeJetzt(props), wertejahr(w.eintritt), mehrfachJetzt(props));
  return (
    <>
      <div className="form-row cols-2">
        <Field
          label="Sonderzahlungen im Jahr in Euro"
          hint="Laut Vertrag, etwa Weihnachtsgeld; zählt zum regelmäßigen Entgelt"
          error={error("sonderzahlungen")}
        >
          {(control) => <input {...control} {...text("sonderzahlungen")} inputMode="decimal" placeholder="0,00" />}
        </Field>
        <Field label="Urlaubstage im Jahr" error={error("urlaubstage")}>
          {(control) => <input {...control} {...text("urlaubstage")} inputMode="decimal" autoComplete="off" />}
        </Field>
      </div>
      <div aria-live="polite" className={lage ? undefined : "visually-hidden"}>
        {lage && (
          <div className={lage.ton === "warn" ? "banner" : "banner banner-info"} role="note">
            {lage.ton === "warn" && <Icon name="alert" />}
            <span>{lage.text}</span>
          </div>
        )}
      </div>
      {(lage?.uebergangsbereich || (!w.uebergangsbereich && w.art === "beschaeftigt")) && (
        <label className="checkbox">
          <input type="checkbox" checked={w.uebergangsbereich} onChange={(e) => set("uebergangsbereich", e.target.checked)} />
          Übergangsbereich anwenden (abwählen, wenn weitere Beschäftigungen zusammen über der Grenze liegen)
        </label>
      )}
    </>
  );
}

export function Arbeitszeit({ w, set, text, error, gelesen }: AbschnittProps) {
  if (w.art === "ggf") return null;
  const woche = wochenstunden(gelesen.arbeitszeit);
  const fehler = WOCHENTAGE.map((_, i) => error(`tag${i as 0}`)).find(Boolean);
  return (
    <>
      <FieldGroup
        label="Arbeitszeit in Stunden"
        error={fehler}
        hint={woche > 0 ? `${formatHundredths(woche)} Stunden in der Woche` : "Je Wochentag; OpenBuch prüft damit den Mindestlohn"}
      >
        <div className="lohn-woche">
          {WOCHENTAGE.map((tag, i) => (
            <label key={tag}>
              <span>{tag}</span>
              <input {...text(`tag${i as 0}`)} inputMode="decimal" autoComplete="off" aria-invalid={error(`tag${i as 0}`) ? true : undefined} />
            </label>
          ))}
        </div>
      </FieldGroup>
      <label className="checkbox">
        <input type="checkbox" checked={w.arbeitetFeiertags} onChange={(e) => set("arbeitetFeiertags", e.target.checked)} />
        Arbeitet auch an Feiertagen
      </label>
    </>
  );
}

/** Ersatzverfahren, solange die Steuer-ID fehlt (§ 39c Abs. 1 EStG) */
export function OhneSteuerId({ w, set }: AbschnittProps) {
  return (
    <Field
      label="Solange die Identifikationsnummer fehlt"
      hint="Klasse VI, wenn die Person sie schuldhaft nicht nennt; sonst die voraussichtlichen Merkmale für höchstens drei Monate (§ 39c Abs. 1 EStG)"
    >
      {(control) => (
        <select
          {...control}
          value={w.ohneSteuerId}
          onChange={(e) => {
            const wahl = e.target.value as LohnZusatz["ohneSteuerId"];
            set("ohneSteuerId", wahl);
            if (wahl === "klasse6") set("steuerklasse", 6);
          }}
        >
          <option value="">noch nicht geklärt, Abrechnung wartet</option>
          <option value="klasse6">nach Steuerklasse VI abrechnen</option>
          <option value="voraussichtlich">nach den Merkmalen unten abrechnen</option>
        </select>
      )}
    </Field>
  );
}

/** Freibetrag und Hinzurechnungsbetrag je Monat, wie sie in den ELStAM stehen */
export function Freibetraege({ text, error }: AbschnittProps) {
  return (
    <>
      <Field label="Freibetrag im Monat in Euro" error={error("freibetrag")}>
        {(control) => <input {...control} {...text("freibetrag")} inputMode="decimal" placeholder="0,00" />}
      </Field>
      <Field label="Hinzurechnungsbetrag im Monat in Euro" error={error("hinzurechnung")}>
        {(control) => <input {...control} {...text("hinzurechnung")} inputMode="decimal" placeholder="0,00" />}
      </Field>
    </>
  );
}

/** Tatsächliche Beiträge zur privaten Versicherung; daraus rechnet die Abrechnung den Zuschuss */
export function PrivateBeitraege({ text, error }: AbschnittProps) {
  const zuschuss = "Den Zuschuss des Arbeitgebers rechnet OpenBuch: die Hälfte, bis zum gesetzlichen Höchstbetrag";
  return (
    <>
      <Field label="Krankenversicherung im Monat in Euro" hint={zuschuss} error={error("pkvBeitragKv")}>
        {(control) => <input {...control} {...text("pkvBeitragKv")} inputMode="decimal" placeholder="0,00" />}
      </Field>
      <Field label="Pflegeversicherung im Monat in Euro" error={error("pkvBeitragPv")}>
        {(control) => <input {...control} {...text("pkvBeitragPv")} inputMode="decimal" placeholder="0,00" />}
      </Field>
    </>
  );
}

/** Freiwillig versichert kann nur sein, wer über der Jahresarbeitsentgeltgrenze verdient (§ 6 Abs. 1 Nr. 1 SGB V) */
export function FreiwilligVersichert(props: AbschnittProps) {
  const { w, set } = props;
  const jahr = wertejahr(w.eintritt);
  const grenze = svBeschaeftigtJahr(jahr)?.werte.jaeg ?? Number.POSITIVE_INFINITY;
  const { monatsgehalt, sonderzahlungen } = betraegeJetzt(props);
  if (w.art !== "beschaeftigt" || w.krankenversicherung !== "gesetzlich" || (!w.kvFreiwillig && monatsgehalt * 12 + sonderzahlungen <= grenze * 12))
    return null;
  return (
    <label className="checkbox">
      <input type="checkbox" checked={w.kvFreiwillig} onChange={(e) => set("kvFreiwillig", e.target.checked)} />
      Freiwillig versichert: Das Jahresgehalt liegt über {formatEuro(grenze * 12)}, auch im nächsten Jahr
    </label>
  );
}

function KindFelder({
  k,
  i,
  set,
  remove,
  error,
}: {
  k: Kind;
  i: number;
  set: (patch: Partial<Kind>) => void;
  remove: () => void;
  error: AbschnittProps["error"];
}) {
  const nr = <span className="visually-hidden"> Kind {i + 1}</span>;
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={k.vorname || `Kind ${i + 1}`}>
      <div className="form-row cols-3">
        <Field label={<>Vorname{nr}</>}>
          {(control) => <input {...control} value={k.vorname} onChange={(e) => set({ vorname: e.target.value })} maxLength={100} autoComplete="off" />}
        </Field>
        <Field label={<>Geburtsdatum{nr}</>} error={error(`kind${i}`)}>
          {(control) => (
            <DatumFeld {...control} value={k.geburtsdatum} max={germanDay(new Date())} onChange={(geburtsdatum) => set({ geburtsdatum })} required />
          )}
        </Field>
        <Field label={<>Nachweis erhalten am{nr}</>} error={error(`nachweis${i}`)}>
          {(control) => <DatumFeld {...control} value={k.nachweisAm ?? ""} onChange={(tag) => set({ nachweisAm: tag || null })} />}
        </Field>
      </div>
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <label className="checkbox">
          <input type="checkbox" checked={k.digital} onChange={(e) => set({ digital: e.target.checked })} />
          Digital nachgewiesen (DaBPV)
        </label>
        <button type="button" className="btn btn-ghost btn-sm" onClick={remove}>
          Entfernen{nr}
        </button>
      </div>
    </div>
  );
}

/** Elterneigenschaft und Kinder: daraus folgen Zuschlag und Abschläge der Pflegeversicherung je Monat */
export function Kinder({ w, set, error }: AbschnittProps) {
  // Vor der Erfassung mit Geburtsdatum gelten Zahl und Haken aus Habens Spalten
  const erfasst = w.angaben?.kinder ?? null;
  const kinder = erfasst ?? [];
  const elternteil = erfasst ? w.angaben!.elternteil : w.kinderUnter25 > 0;
  const setKinder = (patch: Partial<Pick<PersonAngaben, "elternteil" | "kinder">>) =>
    set("angaben", { ...(w.angaben ?? LEERE_ANGABEN), elternteil, kinder, ...patch });
  return (
    <>
      {!erfasst && w.kinderUnter25 === 0 && (
        <Optionsfelder
          label="Kinder"
          options={[
            { value: "nein", label: "Keine Kinder: ab 23 mit Zuschlag" },
            { value: "ja", label: "Hat Kinder, auch erwachsene (nachgewiesen)" },
          ]}
          value={w.kinderlosenzuschlag ? "nein" : null}
          onChange={(antwort) => setKinder({ elternteil: antwort === "ja" })}
        />
      )}
      {!erfasst && w.kinderUnter25 > 0 && (
        <div className="banner" role="note">
          <Icon name="alert" />
          <span>
            Bisher steht hier nur die Zahl {w.kinderUnter25} der Kinder unter 25. Trag sie mit Geburtsdatum ein, dann endet der Abschlag im richtigen Monat.
          </span>
        </div>
      )}
      {(erfasst || w.kinderUnter25 > 0) && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={elternteil || kinder.length > 0}
            disabled={kinder.length > 0}
            onChange={(e) => setKinder({ elternteil: e.target.checked })}
          />
          Hat Kinder, auch erwachsene (nachgewiesen): kein Zuschlag für Kinderlose
        </label>
      )}
      {kinder.map((k, i) => (
        <KindFelder
          key={i}
          k={k}
          i={i}
          error={error}
          set={(patch) => setKinder({ kinder: kinder.map((alt, j) => (j === i ? { ...alt, ...patch } : alt)) })}
          remove={() => setKinder({ kinder: kinder.filter((_, j) => j !== i) })}
        />
      ))}
      {kinder.length < 20 && (
        <AddButton flush onClick={() => setKinder({ elternteil: true, kinder: [...kinder, NEUES_KIND] })}>
          Kind unter 25 hinzufügen
        </AddButton>
      )}
    </>
  );
}

/** Schlüssel der Meldungen: abgeleitet und nur zu lesen; eigene braucht nur, wer einen Sonderfall mit der Kasse geklärt hat */
export function Schluessel(props: AbschnittProps) {
  const { w, feld, error } = props;
  const abgeleitet = abgeleiteteSchluessel({ ...w, monatsgehalt: props.gelesen.monatsgehalt }, mehrfachJetzt(props));
  if (!abgeleitet) return null;
  const { personengruppe, beitragsgruppen, grund } = abgeleitet;
  return (
    <>
      <div className="form-row cols-2">
        <Field label="Personengruppe" hint={`Leer gilt ${personengruppe}`} error={error("personengruppe")}>
          {(control) => <input {...control} {...feld("personengruppe")} inputMode="numeric" className="mono" placeholder={personengruppe} />}
        </Field>
        <Field label="Beitragsgruppenschlüssel" hint={`Leer gilt ${beitragsgruppen}: ${grund}`} error={error("beitragsgruppen")}>
          {(control) => <input {...control} {...feld("beitragsgruppen")} inputMode="numeric" className="mono" placeholder={beitragsgruppen} />}
        </Field>
      </div>
      {eigeneSchluessel(w) && (
        <Field
          label="Warum andere Schlüssel?"
          hint="Mit anderen Schlüsseln rechnet OpenBuch den Lohn nicht; er kommt dann aus einem anderen Lohnprogramm"
          error={error("schluesselNotiz")}
        >
          {(control) => <input {...control} {...feld("schluesselNotiz")} maxLength={300} autoComplete="off" />}
        </Field>
      )}
    </>
  );
}

const GESCHLECHT = { "": "keine Angabe", w: "weiblich", m: "männlich", d: "divers", x: "unbestimmt" } as const;
const FAMILIENSTAND = { "": "keine Angabe", ledig: "ledig", verheiratet: "verheiratet", geschieden: "geschieden", verwitwet: "verwitwet" } as const;

function Auswahl<T extends string>({ label, werte, value, onChange }: { label: string; werte: Record<T, string>; value: T; onChange: (value: T) => void }) {
  return (
    <Field label={label}>
      {(control) => (
        <Select
          {...control}
          value={value}
          onChange={(key) => onChange(key as T)}
          options={Object.entries<string>(werte).map(([key, text]) => ({ value: key, label: text }))}
        />
      )}
    </Field>
  );
}

/** Seltene Angaben zur Person: gebraucht für die Anmeldung ohne Versicherungsnummer und die Personalakte */
export function WeiterePersonendaten({ w, set }: AbschnittProps): ReactNode {
  const id = useId();
  const [offen, setOffen] = useState(false);
  const angaben = w.angaben ?? { ...LEERE_ANGABEN, kinder: null };
  const setze = (patch: Partial<PersonAngaben>) => set("angaben", { ...angaben, ...patch });
  const text = (key: "titel" | "namenszusatz" | "geburtsname" | "geburtsort" | "geburtsland" | "staatsangehoerigkeit", label: string, maxLength: number) => (
    <Field label={label}>
      {(control) => <input {...control} value={angaben[key]} onChange={(e) => setze({ [key]: e.target.value })} maxLength={maxLength} autoComplete="off" />}
    </Field>
  );
  const kurz = [angaben.geburtsname && `geb. ${angaben.geburtsname}`, angaben.geburtsort, angaben.staatsangehoerigkeit].filter(Boolean).join(", ");
  return (
    <EinklappAbschnitt
      id={id}
      titel="Weitere Angaben zur Person"
      kurz={kurz || "für die Anmeldung ohne Versicherungsnummer"}
      offen={offen}
      onOffen={setOffen}
      ebene={2}
    >
      <div className="form-row cols-2">
        {text("titel", "Titel", 20)}
        {text("namenszusatz", "Namenszusatz", 60)}
        {text("geburtsname", "Geburtsname", 100)}
        {text("geburtsort", "Geburtsort", 100)}
        {text("geburtsland", "Geburtsland", 60)}
        {text("staatsangehoerigkeit", "Staatsangehörigkeit", 60)}
        <Auswahl label="Geschlecht" werte={GESCHLECHT} value={angaben.geschlecht} onChange={(geschlecht) => setze({ geschlecht })} />
        <Auswahl label="Familienstand" werte={FAMILIENSTAND} value={angaben.familienstand} onChange={(familienstand) => setze({ familienstand })} />
      </div>
    </EinklappAbschnitt>
  );
}
