import {
  BESCHAEFTIGUNGSARTEN,
  BESCHAEFTIGUNGSGRUPPEN,
  type Beschaeftigungsart,
  type Beschaeftigungsgruppe,
  currentMonth,
  formatEuro,
  kalenderjahr,
  type Kurzfristig,
  kurzfristigPruefung,
  type Mehrfach,
  mehrfachImMonat,
  monatsdurchschnitt,
  sozialversicherungJahr,
  WEITERE_ARTEN,
  type WeitereBeschaeftigung,
} from "@haben/core";
import type { ReactNode } from "react";
import type { PersonAngaben } from "../../server/db/openbuch/lohn.ts";
import { AddButton } from "../AddButton.tsx";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { Icon } from "../Icon.tsx";
import { Optionsfelder } from "../Optionsfelder.tsx";
import type { AbschnittProps } from "../MitarbeiterAbschnitte.tsx";
import { BetragFeld } from "./BetragFeld.tsx";
import { LEERE_ANGABEN } from "./mitarbeiter-zusatz.ts";
import { artWahl, BESTEUERUNG, type Besteuerung, besteuerung, besteuerungen, nachArtWahl, nachBesteuerung, NEUE_WEITERE } from "./sonderfaelle.ts";

/* Felder der Sonderfälle im Mitarbeiterformular (Werte und Prüfung: sonderfaelle.ts); sie zeigen sich erst, wenn sie gebraucht werden */

/** Monat, für den das Formular rechnet: der laufende, bei späterem Eintritt dessen Monat, soweit Werte vorliegen */
function rechenmonat(eintritt: string): [number, number] {
  const { year, month } = currentMonth();
  const [jahr, monat] = eintritt ? [kalenderjahr(eintritt), Number(eintritt.slice(5, 7))] : [year, month];
  return (jahr > year || (jahr === year && monat > month)) && sozialversicherungJahr(jahr) ? [jahr, monat] : [year, month];
}

/** Was die weiteren Beschäftigungen im laufenden Monat bedeuten, bei späterem Eintritt in dessen Monat */
export function mehrfachJetzt({ w, gelesen }: Pick<AbschnittProps, "w" | "gelesen">): Mehrfach | null {
  const [jahr, monat] = rechenmonat(w.eintritt);
  const grenze = sozialversicherungJahr(jahr)?.werte.geringfuegigkeitsgrenze;
  const weitere = (w.angaben?.weitere ?? []).filter((x) => x.von);
  if (grenze === undefined || w.art === "ggf" || w.gruppe === "kurzfristig" || weitere.length === 0 || !w.eintritt) return null;
  const eigene = {
    ...{ entgelt: gelesen.monatsgehalt + Math.round(gelesen.sonderzahlungen / 12), eintritt: w.eintritt, austritt: w.austritt },
    kvFrei: w.krankenversicherung === "privat" || w.kvFreiwillig,
  };
  return mehrfachImMonat(eigene, weitere, jahr, monat, grenze);
}

const setzeAngaben = ({ w, set }: Pick<AbschnittProps, "w" | "set">, patch: Partial<PersonAngaben>) =>
  set("angaben", { ...(w.angaben ?? { ...LEERE_ANGABEN, kinder: null }), ...patch });

/** Art der Beschäftigung; die besonderen stehen in einer eigenen Gruppe */
export function ArtWahl({
  w,
  set,
  arten,
  describedBy,
}: Pick<AbschnittProps, "w" | "set"> & { arten: readonly Beschaeftigungsart[]; describedBy: string | undefined }) {
  return (
    <Field label="Art der Beschäftigung" describedBy={describedBy}>
      {(control) => (
        <select
          {...control}
          value={artWahl(w)}
          onChange={(e) => {
            const neu = nachArtWahl(e.target.value as Beschaeftigungsart | Beschaeftigungsgruppe);
            for (const key of Object.keys(neu) as (keyof typeof neu)[]) set(key, neu[key]);
          }}
        >
          {arten.map((key) => (
            <option key={key} value={key}>
              {BESCHAEFTIGUNGSARTEN[key]}
            </option>
          ))}
          <optgroup label="Besondere Beschäftigungen">
            {Object.entries(BESCHAEFTIGUNGSGRUPPEN).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </optgroup>
        </select>
      )}
    </Field>
  );
}

function Hinweis({ warnung = false, children }: { warnung?: boolean; children: ReactNode }) {
  return (
    <div className={warnung ? "banner" : "banner banner-info"} role="note">
      {warnung && <Icon name="alert" />}
      <span>{children}</span>
    </div>
  );
}

/** Zeitgrenzen und Berufsmäßigkeit einer kurzfristigen Beschäftigung, mit dem Stand des Jahres */
export function KurzfristigFelder({ w, set, gelesen, kurzfristigVorher }: AbschnittProps) {
  if (w.gruppe !== "kurzfristig") return null;
  const setze = (patch: Partial<Kurzfristig>) => set("kurzfristig", { ...w.kurzfristig, ...patch });
  const vorher = [
    ...kurzfristigVorher,
    ...(w.angaben?.weitere ?? []).flatMap((x) =>
      x.art === "kurzfristig" && x.von && x.bis && x.von <= w.eintritt ? [{ von: x.von, bis: x.bis, arbeitstage: x.arbeitstage }] : [],
    ),
  ];
  const zeitraum = w.eintritt && w.austritt && w.austritt >= w.eintritt ? { von: w.eintritt, bis: w.austritt } : null;
  const p = zeitraum && kurzfristigPruefung({ ...zeitraum, arbeitszeit: gelesen.arbeitszeit, vorher, landwirtschaft: w.kurzfristig.landwirtschaft });
  const grenze = sozialversicherungJahr(rechenmonat(w.eintritt)[0])?.werte.geringfuegigkeitsgrenze ?? 0;
  const lohn = zeitraum && gelesen.monatsgehalt > 0 ? monatsdurchschnitt(gelesen.monatsgehalt, zeitraum.von, zeitraum.bis) : 0;
  const berufsmaessigFragen = lohn > grenze || w.kurzfristig.berufsmaessig !== "";
  return (
    <>
      {p && (
        <Hinweis warnung={!p.ok}>
          {p.tage} Kalendertage{p.arbeitstage === null ? "" : `, ${p.arbeitstage} Arbeitstage`}
          {vorher.length > 0 ? " mit den früheren des Jahres" : ""}: {p.ok ? "innerhalb" : "über"} der Grenze ({p.grenze.text} im Kalenderjahr, über alle
          Arbeitgeber zusammen).{p.ok ? "" : " Lege die Beschäftigung als Minijob oder als sozialversicherungspflichtig an."}
        </Hinweis>
      )}
      <label className="checkbox">
        <input type="checkbox" checked={w.kurzfristig.landwirtschaft} onChange={(e) => setze({ landwirtschaft: e.target.checked })} />
        Landwirtschaftlicher Betrieb: 15 Wochen oder 90 Arbeitstage
      </label>
      {berufsmaessigFragen && (
        <Optionsfelder
          label="Übt die Person die Beschäftigung berufsmäßig aus?"
          options={[
            { value: "nein", label: "Nein, etwa Schüler, Studenten, Rentner, Hausleute oder neben einem Hauptberuf" },
            { value: "ja", label: "Ja, etwa arbeitslos gemeldet oder in unbezahltem Urlaub: Sie ist dann versicherungspflichtig" },
          ]}
          value={w.kurzfristig.berufsmaessig || null}
          onChange={(berufsmaessig) => setze({ berufsmaessig })}
        />
      )}
    </>
  );
}

function WeitereZeile({
  x,
  i,
  set,
  remove,
  error,
}: {
  x: WeitereBeschaeftigung;
  i: number;
  set: (patch: Partial<WeitereBeschaeftigung>) => void;
  remove: () => void;
  error: AbschnittProps["error"];
}) {
  return (
    <div className="stack sub-group" style={{ gap: 12 }} role="group" aria-label={x.arbeitgeber || `Weitere Beschäftigung ${i + 1}`}>
      <div className="form-row cols-2">
        <Field label="Anderer Arbeitgeber" error={error(`weitere${i}`)}>
          {(control) => <input {...control} value={x.arbeitgeber} onChange={(e) => set({ arbeitgeber: e.target.value })} maxLength={100} autoComplete="off" />}
        </Field>
        <Field label="Art der weiteren Beschäftigung">
          {(control) => (
            <select {...control} value={x.art} onChange={(e) => set({ art: e.target.value as WeitereBeschaeftigung["art"] })}>
              {Object.entries(WEITERE_ARTEN).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Beginn" error={error(`weitereVon${i}`)}>
          {(control) => <DatumFeld {...control} value={x.von} onChange={(von) => set({ von })} required />}
        </Field>
        <Field label={x.art === "kurzfristig" ? "Ende" : "Ende (optional)"} error={error(`weitereBis${i}`)}>
          {(control) => <DatumFeld {...control} value={x.bis ?? ""} onChange={(bis) => set({ bis: bis || null })} />}
        </Field>
        {x.art === "kurzfristig" ? (
          <Field label="Arbeitstage" hint="Im Kalenderjahr dieser Beschäftigung; ohne Angabe zählen nur die Kalendertage">
            {(control) => (
              <input
                {...control}
                value={x.arbeitstage ?? ""}
                inputMode="numeric"
                maxLength={3}
                autoComplete="off"
                onChange={(e) => set({ arbeitstage: /^\d+$/.test(e.target.value) ? Number(e.target.value) : null })}
              />
            )}
          </Field>
        ) : (
          <BetragFeld label="Entgelt im Monat in Euro" value={x.entgelt} onChange={(entgelt) => set({ entgelt })} error={error(`weitereEntgelt${i}`)} />
        )}
        {x.art === "haupt" && (
          <Field label="Krankenversicherung dort" hint="Frei ist, wer mehr als die Jahresarbeitsentgeltgrenze verdient">
            {(control) => (
              <select
                {...control}
                value={x.kvFrei == null ? "" : x.kvFrei ? "frei" : "pflichtig"}
                onChange={(e) => set({ kvFrei: e.target.value === "" ? null : e.target.value === "frei" })}
              >
                <option value="">nicht bekannt</option>
                <option value="pflichtig">pflichtig</option>
                <option value="frei">frei, freiwillig oder privat versichert</option>
              </select>
            )}
          </Field>
        )}
      </div>
      <div className="actions" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="btn btn-ghost btn-sm" onClick={remove}>
          Entfernen<span className="visually-hidden"> {x.arbeitgeber || `weitere Beschäftigung ${i + 1}`}</span>
        </button>
      </div>
    </div>
  );
}

/** Beschäftigungen bei anderen Arbeitgebern: sie zählen für Minijob, Midijob, Beitragsbemessungsgrenze und kurzfristige Beschäftigung */
export function WeitereBeschaeftigungen(props: AbschnittProps) {
  const { w, error } = props;
  if (w.art === "ggf") return null;
  const weitere = w.angaben?.weitere ?? [];
  const setze = (neu: WeitereBeschaeftigung[]) => setzeAngaben(props, { weitere: neu });
  return (
    <>
      {weitere.map((x, i) => (
        <WeitereZeile
          key={i}
          x={x}
          i={i}
          error={error}
          set={(patch) => setze(weitere.map((alt, j) => (j === i ? { ...alt, ...patch } : alt)))}
          remove={() => setze(weitere.filter((_, j) => j !== i))}
        />
      ))}
      {weitere.length < 20 && (
        <AddButton flush onClick={() => setze([...weitere, NEUE_WEITERE])}>
          Weitere Beschäftigung hinzufügen
        </AddButton>
      )}
    </>
  );
}

/** Wie der Lohn besteuert wird, wo es eine Wahl gibt, und wer eine pauschale Steuer trägt */
export function BesteuerungFelder(props: AbschnittProps) {
  const { w, set } = props;
  const moeglich = besteuerungen(w, mehrfachJetzt(props));
  if (w.art === "ggf" || moeglich.length === 1) return null;
  const wahl = besteuerung(w);
  return (
    <>
      <Field label="Besteuerung">
        {(control) => (
          <select
            {...control}
            value={wahl}
            onChange={(e) => {
              const neu = nachBesteuerung(e.target.value as Besteuerung);
              set("pauschal", neu.pauschal);
              set("pauschsteuer", neu.pauschsteuer);
            }}
          >
            {moeglich.map((key) => (
              <option key={key} value={key}>
                {BESTEUERUNG[key]}
              </option>
            ))}
          </select>
        )}
      </Field>
      {wahl === "25" && (
        <>
          <p className="field-hint">
            Geht bis 18 zusammenhängende Arbeitstage, im Durchschnitt der ganzen Beschäftigung höchstens {formatEuro(150_00)} je Arbeitstag und 19 € je Stunde.
            OpenBuch prüft das jeden Monat.
          </p>
          <label className="checkbox">
            <input type="checkbox" checked={w.kurzfristig.sofort} onChange={(e) => set("kurzfristig", { ...w.kurzfristig, sofort: e.target.checked })} />
            Unvorhergesehen sofort gebraucht: Die Grenze je Arbeitstag gilt nicht
          </label>
        </>
      )}
      {wahl !== "elstam" && (
        <label className="checkbox">
          <input type="checkbox" checked={w.pauschsteuerSelbst} onChange={(e) => set("pauschsteuerSelbst", e.target.checked)} />
          Die Person trägt die pauschale Steuer selbst: Sie geht vom Auszahlungsbetrag ab
        </label>
      )}
    </>
  );
}

/** Befreiung von der Rentenversicherungspflicht im Minijob mit dem Tag des Antrags; er bestimmt den ersten Monat */
export function RvBefreiung(props: AbschnittProps) {
  const { w, set, error } = props;
  const { rvAntragAm, rvAufhebungAm } = w.angaben ?? { rvAntragAm: null, rvAufhebungAm: null };
  const befreit = w.rvBefreit || rvAntragAm !== null;
  return (
    <>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={befreit}
          onChange={(e) => {
            set("rvBefreit", e.target.checked);
            if (!e.target.checked) setzeAngaben(props, { rvAntragAm: null, rvAufhebungAm: null });
          }}
        />
        Von der Rentenversicherungspflicht befreit
      </label>
      {befreit && (
        <div className="form-row cols-2">
          <Field label="Antrag eingegangen am" hint="Gilt ab diesem Monat, auch für alle anderen Minijobs der Person">
            {(control) => <DatumFeld {...control} value={rvAntragAm ?? ""} onChange={(tag) => setzeAngaben(props, { rvAntragAm: tag || null })} />}
          </Field>
          <Field label="Aufhebung eingegangen am (optional)" hint="Einmal möglich, gilt ab dem Monat danach" error={error("rvAufhebungAm")}>
            {(control) => <DatumFeld {...control} value={rvAufhebungAm ?? ""} onChange={(tag) => setzeAngaben(props, { rvAufhebungAm: tag || null })} />}
          </Field>
        </div>
      )}
    </>
  );
}
