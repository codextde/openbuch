import {
  formatEuro,
  formatHundredths,
  germanDay,
  KONFESSIONEN,
  type KurzfristigeZeit,
  monatslohn,
  type Beschaeftigungsart,
  type Konfession,
} from "@haben/core";
import { type ReactNode, useId } from "react";
import { DatumFeld } from "./DatumFeld.tsx";
import { Field } from "./Field.tsx";
import { ibanAnzeige, IbanInput } from "./IbanInput.tsx";
import { Arbeitszeit, Entgelt, Freibetraege, FreiwilligVersichert, Kinder, OhneSteuerId, PrivateBeitraege, Schluessel } from "./lohn/MitarbeiterZusatz.tsx";
import { KostenstelleWahl } from "./KostenstelleWahl.tsx";
import { KasseWahl } from "./lohn/KasseWahl.tsx";
import { EigeneKasseFelder, VerhaeltnisFeld } from "./lohn/MeldeangabenFelder.tsx";
import { ArtWahl, BesteuerungFelder, KurzfristigFelder, RvBefreiung, WeitereBeschaeftigungen } from "./lohn/Sonderfaelle.tsx";
import { AktivrenteFeld, RenteFelder } from "./lohn/RenteFelder.tsx";
import { GRUPPEN_HINWEIS } from "./lohn/sonderfaelle.ts";
import { wochenstunden } from "./lohn/mitarbeiter-zusatz.ts";
import type { MitarbeiterFeld, MitarbeiterWerte, Texte } from "./mitarbeiter-pruefung.ts";
import type { getKassenAuswahl } from "../server/functions/krankenkassen.ts";

/* Die Abschnitte des Mitarbeiterformulars (MitarbeiterForm); jedes Feld mit Meldung trägt seinen Schlüssel aus mitarbeiter-pruefung.ts */

type Eingabe = { value: string; onChange: (e: { target: { value: string } }) => void };

/** Felder, die als Text direkt in den Werten stehen */
type TextFeld =
  | "vorname"
  | "nachname"
  | "strasse"
  | "plz"
  | "ort"
  | "steuerId"
  | "krankenkasse"
  | "krankenkasseBetriebsnummer"
  | "personengruppe"
  | "beitragsgruppen"
  | "taetigkeitsschluessel"
  | "schluesselNotiz"
  | "svNummer";

export interface AbschnittProps {
  w: MitarbeiterWerte;
  /** Werte mit den Beträgen und Zahlen, wie sie gerade in den Feldern stehen */
  gelesen: MitarbeiterWerte;
  set: <K extends keyof MitarbeiterWerte>(key: K, value: MitarbeiterWerte[K]) => void;
  /** Felder, die erst beim Speichern gelesen werden (Beträge, Sätze, Zahlen) */
  text: (key: keyof Texte) => Eingabe;
  feld: (key: TextFeld) => Eingabe;
  error: (key: MitarbeiterFeld) => string | undefined;
  /** Hinterlegte Krankenkassen und die Teilnahme am U1-Verfahren */
  kassen: Awaited<ReturnType<typeof getKassenAuswahl>>;
  /** Frühere kurzfristige Beschäftigungen der Person hier im Betrieb */
  kurzfristigVorher: readonly KurzfristigeZeit[];
}

const STEUERKLASSEN = ["I", "II", "III", "IV", "V", "VI"];

export function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <fieldset className="form-section">
      <legend>{titel}</legend>
      {children}
    </fieldset>
  );
}

export function Person({ w, set, feld, error }: AbschnittProps) {
  return (
    <Abschnitt titel="Person">
      <div className="form-row cols-2">
        <Field label="Vorname" error={error("vorname")}>
          {(control) => <input {...control} {...feld("vorname")} required maxLength={100} autoComplete="off" />}
        </Field>
        <Field label="Nachname" error={error("nachname")}>
          {(control) => <input {...control} {...feld("nachname")} required maxLength={100} autoComplete="off" />}
        </Field>
      </div>
      <Field label="Straße und Hausnummer">{(control) => <input {...control} {...feld("strasse")} maxLength={200} autoComplete="off" />}</Field>
      <div className="form-row cols-place">
        <Field label="PLZ">{(control) => <input {...control} {...feld("plz")} inputMode="numeric" maxLength={10} autoComplete="off" />}</Field>
        <Field label="Ort">{(control) => <input {...control} {...feld("ort")} maxLength={100} autoComplete="off" />}</Field>
        <Field label="Geburtsdatum" error={error("geburtsdatum")}>
          {(control) => <DatumFeld {...control} value={w.geburtsdatum} max={germanDay(new Date())} onChange={(wert) => set("geburtsdatum", wert)} required />}
        </Field>
      </div>
      <Field label="IBAN für die Auszahlung" error={error("iban")}>
        {(control) => (
          <IbanInput
            {...control}
            value={ibanAnzeige(w.iban)}
            onChange={(v) => set("iban", v)}
            className="mono"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
          />
        )}
      </Field>
    </Abschnitt>
  );
}

/** Was der Stundenlohn bei der vereinbarten Arbeitszeit im Monat ergibt */
function ueblicherMonat({ gelesen }: AbschnittProps): string {
  const stunden = wochenstunden(gelesen.arbeitszeit);
  return gelesen.stundenlohn && stunden > 0
    ? `Üblich sind ${formatEuro(monatslohn(gelesen.stundenlohn, stunden))} im Monat (${formatHundredths(stunden)} Stunden in der Woche × 13/3)`
    : "Mit der Arbeitszeit unten folgt daraus der übliche Monatslohn";
}

const MIT_SOZIALVERSICHERUNG =
  "Abrechnungen mit Sozialversicherung sind ein Entwurf zum Gegenprüfen, bis ein echter Fall gegen ein Lohnprogramm gerechnet ist.";

export function Beschaeftigung({ arten, ...props }: AbschnittProps & { arten: readonly Beschaeftigungsart[] }) {
  const { w, set, text, error } = props;
  const hinweisId = useId();
  const mitSozialversicherung = w.art === "beschaeftigt";
  return (
    <Abschnitt titel="Beschäftigung">
      <div className="form-row cols-2">
        <ArtWahl w={w} set={set} arten={arten} describedBy={mitSozialversicherung ? hinweisId : undefined} />
        {w.stundenlohn === null ? (
          <Field label="Monatsgehalt brutto in Euro" error={error("monatsgehalt")}>
            {(control) => <input {...control} {...text("monatsgehalt")} inputMode="decimal" placeholder="0,00" required />}
          </Field>
        ) : (
          <Field label="Stundenlohn brutto in Euro" hint={ueblicherMonat(props)} error={error("stundenlohn")}>
            {(control) => <input {...control} {...text("stundenlohn")} inputMode="decimal" placeholder="0,00" required />}
          </Field>
        )}
        <Field label="Eintritt" error={error("eintritt")}>
          {(control) => <DatumFeld {...control} value={w.eintritt} onChange={(wert) => set("eintritt", wert)} required />}
        </Field>
        <Field label={w.gruppe === "kurzfristig" ? "Vereinbartes Ende" : "Austritt (optional)"} error={error("austritt")}>
          {(control) => <DatumFeld {...control} value={w.austritt ?? ""} onChange={(wert) => set("austritt", wert || null)} />}
        </Field>
      </div>
      <div id={hinweisId} className="field-hint" aria-live="polite">
        {[w.gruppe && GRUPPEN_HINWEIS[w.gruppe], mitSozialversicherung && MIT_SOZIALVERSICHERUNG].filter(Boolean).join(" ")}
      </div>
      {w.art !== "ggf" && (
        <label className="checkbox">
          <input type="checkbox" checked={w.stundenlohn !== null} onChange={(e) => set("stundenlohn", e.target.checked ? 0 : null)} />
          Lohn nach Stunden: Die Stunden trägst du jeden Monat ein
        </label>
      )}
      <KostenstelleWahl
        kostenstellen={props.kassen.kostenstellen}
        value={w.kostenstelle}
        onChange={(kennung) => set("kostenstelle", kennung)}
        hint="Wer die Buchhaltung sehen darf, sieht den Lohn dieser Kostenstelle. Hat sie nur eine Person, ist das ihr Gehalt."
      />
      <Entgelt {...props} />
      <Arbeitszeit {...props} />
      <KurzfristigFelder {...props} />
      <WeitereBeschaeftigungen {...props} />
      {w.art === "ggf" && (
        <Field label="Statusfeststellung (§ 7a SGB IV)">
          {(control) => (
            <select
              {...control}
              value={w.statusfeststellung}
              onChange={(e) => set("statusfeststellung", e.target.value as MitarbeiterWerte["statusfeststellung"])}
            >
              <option value="">noch nicht beantragt</option>
              <option value="beantragt">beantragt, noch kein Ergebnis</option>
              <option value="versicherungsfrei">versicherungsfrei festgestellt</option>
              <option value="versicherungspflichtig">versicherungspflichtig festgestellt</option>
            </select>
          )}
        </Field>
      )}
    </Abschnitt>
  );
}

export function Lohnsteuermerkmale(props: AbschnittProps) {
  const { w, set, text, feld, error } = props;
  return (
    <Abschnitt titel="Lohnsteuerabzugsmerkmale (ELStAM)">
      <BesteuerungFelder {...props} />
      <div className="form-row cols-2">
        <Field label="Steuer-ID" error={error("steuerId")}>
          {(control) => <input {...control} {...feld("steuerId")} inputMode="numeric" className="mono" autoComplete="off" />}
        </Field>
        {w.steuerId.trim() === "" && <OhneSteuerId {...props} />}
        <Field label="Steuerklasse">
          {(control) => (
            <select {...control} value={w.steuerklasse} onChange={(e) => set("steuerklasse", Number(e.target.value))}>
              {STEUERKLASSEN.map((k, i) => (
                <option key={k} value={i + 1}>
                  {k}
                </option>
              ))}
            </select>
          )}
        </Field>
        {w.steuerklasse === 4 && (
          <Field label="Faktor (Steuerklasse IV)" error={error("faktor")}>
            {(control) => <input {...control} {...text("faktor")} inputMode="decimal" />}
          </Field>
        )}
        <Field label="Kinderfreibeträge" error={error("kinderfreibetraege")}>
          {(control) => <input {...control} {...text("kinderfreibetraege")} inputMode="decimal" />}
        </Field>
        <Field label="Kirchensteuermerkmal">
          {(control) => (
            <select {...control} value={w.konfession ?? ""} onChange={(e) => set("konfession", (e.target.value || null) as Konfession | null)}>
              <option value="">keine Kirchensteuer</option>
              {Object.entries(KONFESSIONEN).map(([key, label]) => (
                <option key={key} value={key}>
                  {key} – {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Freibetraege {...props} />
      </div>
      <AktivrenteFeld {...props} />
    </Abschnitt>
  );
}

export function KrankenPflege(props: AbschnittProps) {
  const { w, set, text, error } = props;
  return (
    <Abschnitt titel="Kranken- und Pflegeversicherung">
      <div className="form-row cols-2">
        <Field label="Krankenversicherung">
          {(control) => (
            <select {...control} value={w.krankenversicherung} onChange={(e) => set("krankenversicherung", e.target.value as "gesetzlich" | "privat")}>
              <option value="gesetzlich">gesetzlich</option>
              <option value="privat">privat</option>
            </select>
          )}
        </Field>
        {w.krankenversicherung === "gesetzlich" ? (
          // Bei Beschäftigten gehört der Zusatzbeitrag zur Kasse (KasseWahl)
          w.art !== "beschaeftigt" && (
            <Field label="Zusatzbeitrag der Kasse in Prozent" error={error("zusatzbeitrag")}>
              {(control) => <input {...control} {...text("zusatzbeitrag")} inputMode="decimal" />}
            </Field>
          )
        ) : (
          <>
            <Field label="Basisbeitrag im Monat in Euro" hint="Basiskranken- und Pflegeversicherung" error={error("pkvBasisbeitrag")}>
              {(control) => <input {...control} {...text("pkvBasisbeitrag")} inputMode="decimal" />}
            </Field>
            {w.art === "beschaeftigt" ? (
              <PrivateBeitraege {...props} />
            ) : (
              <Field label="Zuschuss des Arbeitgebers im Monat in Euro" error={error("pkvZuschuss")}>
                {(control) => <input {...control} {...text("pkvZuschuss")} inputMode="decimal" />}
              </Field>
            )}
          </>
        )}
      </div>
      <FreiwilligVersichert {...props} />
      <Kinder {...props} />
      <EigeneKasseFelder {...props} />
      {w.art === "beschaeftigt" && <KasseWahl {...props} />}
    </Abschnitt>
  );
}

export function Meldedaten(props: AbschnittProps) {
  const { w, set, feld, error } = props;
  const minijob = w.art === "minijob";
  return (
    <Abschnitt titel="Meldedaten der Sozialversicherung">
      <div className="form-row cols-2">
        <Field label="Versicherungsnummer" error={error("svNummer")}>
          {(control) => <input {...control} {...feld("svNummer")} className="mono uppercase" autoComplete="off" spellCheck={false} autoCapitalize="off" />}
        </Field>
        <Field label="Tätigkeitsschlüssel" error={error("taetigkeitsschluessel")}>
          {(control) => <input {...control} {...feld("taetigkeitsschluessel")} inputMode="numeric" className="mono" />}
        </Field>
      </div>
      <RenteFelder {...props} />
      <VerhaeltnisFeld {...props} />
      <Schluessel {...props} />
      {minijob && (
        <>
          {w.gruppe !== "kurzfristig" && <RvBefreiung {...props} />}
          {props.kassen.u1Teilnahme === null && (
            <label className="checkbox">
              <input type="checkbox" checked={w.u1Satz !== null} onChange={(e) => set("u1Satz", e.target.checked ? 0 : null)} />
              Arbeitgeber nimmt am U1-Verfahren teil (Sätze der Minijob-Zentrale)
            </label>
          )}
        </>
      )}
    </Abschnitt>
  );
}
