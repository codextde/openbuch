import { KONFESSIONEN, type Konfession, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, type ReactNode, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { elstamEintragenFn } from "../../server/functions/lohn-steuer.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { KopierWert } from "../sv-meldeportal/KopierWert.tsx";
import { type ElstamDaten, type ElstamPerson, type MerkmalFeld, merkmaleLesen, merkmalTexte, steuerklasseText } from "./elstam.ts";

export type ElstamDialogArt = "anmeldung" | "abruf" | "abmeldung";

const TITEL: Record<ElstamDialogArt, string> = {
  anmeldung: "anmelden",
  abruf: "Steuermerkmale eintragen",
  abmeldung: "abmelden",
};

/** Werte, die Mein ELSTER beim An- und Abmelden abfragt */
function Ausfuellhilfe({ werte }: { werte: [string, string][] }) {
  return (
    <dl className="facts">
      {werte.map(([name, wert]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>
            <KopierWert name={name} wert={wert} />
          </dd>
        </div>
      ))}
    </dl>
  );
}

function Rahmen(props: {
  titel: string;
  busy: boolean;
  notice: ReturnType<typeof useAction>["notice"];
  form: (element: HTMLElement | null) => void;
  speichern: string;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    props.onSubmit();
  };
  return (
    <FormDialog open title={props.titel} onClose={props.onClose} gesperrt={props.busy}>
      <form ref={props.form} noValidate onSubmit={absenden} className="stack">
        {props.children}
        <NoticeBanner notice={props.notice} />
        <div className="actions">
          <button type="button" className="btn" disabled={props.busy} onClick={props.onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={props.busy}>
            {props.speichern}
          </button>
        </div>
      </form>
    </FormDialog>
  );
}

type DialogProps = { person: ElstamPerson; daten: ElstamDaten; onClose: () => void };

function useEintragen(onClose: () => void) {
  const router = useRouter();
  const eintragen = useServerFn(elstamEintragenFn);
  const { busy, notice, run } = useAction();
  const senden = (data: Parameters<typeof eintragen>[0]["data"]) =>
    void run(async () => {
      await eintragen({ data });
      await router.invalidate({ sync: true });
      onClose();
    });
  return { busy, notice, senden };
}

function Anmeldung({ person, daten, onClose }: DialogProps) {
  const { busy, notice, senden } = useEintragen(onClose);
  const [datum, setDatum] = useState(daten.heute);
  const [refDatum, setRefDatum] = useState(person.eintritt);
  const [haupt, setHaupt] = useState(person.werte.steuerklasse !== 6);
  const [freibetrag, setFreibetrag] = useState("");
  const betrag = freibetrag.trim() ? parseEuro(freibetrag) : 0;
  const pruefung = useSubmitCheck({
    datum: datum ? (datum > daten.heute ? "Der Tag liegt in der Zukunft." : null) : "Wähle den Tag.",
    refDatum: refDatum ? (refDatum < person.eintritt ? "Das Referenzdatum liegt vor dem Eintritt." : null) : "Wähle das Referenzdatum.",
    freibetrag: !haupt && (betrag === null || betrag < 0) ? "Trag den Betrag ein, etwa 1.200,00." : null,
  });
  return (
    <Rahmen
      titel={`${person.name} ${TITEL.anmeldung}`}
      speichern="Anmeldung eintragen"
      busy={busy}
      notice={notice}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check())
          senden({ employeeId: person.id, art: "anmeldung", datum, gueltigAb: refDatum, hauptarbeitgeber: haupt, freibetrag: haupt ? 0 : (betrag ?? 0) });
      }}
    >
      <p className="small muted" style={{ margin: 0 }}>
        Melde die Person in Mein ELSTER unter „ELStAM (Arbeitgeber)“ mit diesen Werten an. Trag danach hier ein, wann das war.
      </p>
      <Ausfuellhilfe
        werte={[
          ["Steuernummer der Firma", daten.steuernummer || "fehlt in den Firmendaten"],
          ["Steuer-ID", person.steuerId],
          ["Geburtsdatum", formatDate(person.geburtsdatum)],
          ["Beginn der Beschäftigung", formatDate(person.eintritt)],
          ["Referenzdatum", refDatum ? formatDate(refDatum) : "wählen"],
          ["Arbeitgeber", haupt ? "Hauptarbeitgeber" : "Nebenarbeitgeber"],
        ]}
      />
      <Field label="Arbeitgeber" hint="Nebenarbeitgeber heißt Steuerklasse VI. Die Person sagt dir, welcher Job der erste ist">
        {(control) => (
          <select {...control} value={haupt ? "haupt" : "neben"} onChange={(e) => setHaupt(e.target.value === "haupt")}>
            <option value="haupt">Hauptarbeitgeber</option>
            <option value="neben">Nebenarbeitgeber</option>
          </select>
        )}
      </Field>
      {!haupt && (
        <Field label="Freibetrag im Jahr in Euro (optional)" hint="Nur auf Wunsch der Person (§ 39a Abs. 1 Nr. 7 EStG)" error={pruefung.error("freibetrag")}>
          {(control) => <input {...control} value={freibetrag} onChange={(e) => setFreibetrag(e.target.value)} inputMode="decimal" autoComplete="off" />}
        </Field>
      )}
      <div className="form-row cols-2">
        <Field label="Referenzdatum" hint="Ab diesem Tag braucht die Firma die Merkmale" error={pruefung.error("refDatum")}>
          {(control) => <DatumFeld {...control} value={refDatum} min={person.eintritt} onChange={setRefDatum} required />}
        </Field>
        <Field label="Angemeldet am" error={pruefung.error("datum")}>
          {(control) => <DatumFeld {...control} value={datum} max={daten.heute} onChange={setDatum} required />}
        </Field>
      </div>
    </Rahmen>
  );
}

function Abmeldung({ person, daten, onClose }: DialogProps) {
  const { busy, notice, senden } = useEintragen(onClose);
  const [datum, setDatum] = useState(daten.heute);
  const [ende, setEnde] = useState(person.austritt ?? "");
  const pruefung = useSubmitCheck({
    datum: datum ? (datum > daten.heute ? "Der Tag liegt in der Zukunft." : null) : "Wähle den Tag.",
    ende: ende ? null : "Wähle den letzten Tag.",
  });
  return (
    <Rahmen
      titel={`${person.name} ${TITEL.abmeldung}`}
      speichern="Abmeldung eintragen"
      busy={busy}
      notice={notice}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check()) senden({ employeeId: person.id, art: "abmeldung", datum, gueltigAb: ende });
      }}
    >
      <p className="small muted" style={{ margin: 0 }}>
        Melde die Person in Mein ELSTER unter „ELStAM (Arbeitgeber)“ ab, sobald die letzte Abrechnung fertig ist. Sonst bekommt der nächste Arbeitgeber nur
        Steuerklasse VI.
      </p>
      <Ausfuellhilfe
        werte={[
          ["Steuer-ID", person.steuerId],
          ["Geburtsdatum", formatDate(person.geburtsdatum)],
          ["Ende der Beschäftigung", ende ? formatDate(ende) : "wählen"],
        ]}
      />
      <div className="form-row cols-2">
        <Field label="Letzter Tag der Beschäftigung" error={pruefung.error("ende")}>
          {(control) => <DatumFeld {...control} value={ende} min={person.eintritt} onChange={setEnde} required />}
        </Field>
        <Field label="Abgemeldet am" error={pruefung.error("datum")}>
          {(control) => <DatumFeld {...control} value={datum} max={daten.heute} onChange={setDatum} required />}
        </Field>
      </div>
    </Rahmen>
  );
}

function Abruf({ person, daten, onClose }: DialogProps) {
  const { busy, notice, senden } = useEintragen(onClose);
  const [datum, setDatum] = useState(daten.heute);
  const [ab, setAb] = useState(person.eintritt.slice(0, 7) > daten.laufend ? person.eintritt.slice(0, 7) : daten.laufend);
  const [texte, setTexte] = useState(() => merkmalTexte(person.werte));
  const { werte, fehler } = merkmaleLesen(texte, person.privat);
  const pruefung = useSubmitCheck<MerkmalFeld | "datum">({
    ...fehler,
    datum: datum ? (datum > daten.heute ? "Der Tag liegt in der Zukunft." : null) : "Wähle den Tag.",
  });
  const set = (teil: Partial<typeof texte>) => setTexte((t) => ({ ...t, ...teil }));
  const betrag = (key: Exclude<MerkmalFeld, "datum">, label: string, hint?: string) => (
    <Field label={label} {...(hint ? { hint } : {})} error={pruefung.error(key)}>
      {(control) => <input {...control} value={texte[key]} onChange={(e) => set({ [key]: e.target.value })} inputMode="decimal" autoComplete="off" />}
    </Field>
  );
  return (
    <Rahmen
      titel={`${TITEL.abruf}: ${person.name}`}
      speichern="Übernehmen"
      busy={busy}
      notice={notice}
      form={pruefung.form}
      onClose={onClose}
      onSubmit={() => {
        if (pruefung.check()) senden({ employeeId: person.id, art: "abruf", datum, gueltigAb: ab, werte });
      }}
    >
      <p className="small muted" style={{ margin: 0 }}>
        Trag ein, was Mein ELSTER zeigt. Die Werte gelten ab ihrem Monat in den Lohndaten; Entwürfe ab dann rechnet OpenBuch neu.
      </p>
      <div className="form-row cols-2">
        <Field label="Gültig ab">{(control) => <MonthPicker {...control} value={ab} onChange={setAb} />}</Field>
        <Field label="Abgerufen am" error={pruefung.error("datum")}>
          {(control) => <DatumFeld {...control} value={datum} max={daten.heute} onChange={setDatum} required />}
        </Field>
        <Field label="Steuerklasse">
          {(control) => (
            <select {...control} value={texte.steuerklasse} onChange={(e) => set({ steuerklasse: Number(e.target.value) })}>
              {[1, 2, 3, 4, 5, 6].map((k) => (
                <option key={k} value={k}>
                  {steuerklasseText(k)}
                </option>
              ))}
            </select>
          )}
        </Field>
        {texte.steuerklasse === 4 && betrag("faktor", "Faktor (optional)", "Etwa 0,923")}
        {texte.steuerklasse < 5 && betrag("kinder", "Kinderfreibeträge")}
        <Field label="Kirchensteuermerkmal">
          {(control) => (
            <select {...control} value={texte.konfession} onChange={(e) => set({ konfession: e.target.value as Konfession | "" })}>
              <option value="">keine Kirchensteuer</option>
              {Object.entries(KONFESSIONEN).map(([key, label]) => (
                <option key={key} value={key}>
                  {key} – {label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {betrag("freibetrag", "Freibetrag im Monat in Euro")}
        {betrag("freibetragJahr", "Freibetrag im Jahr in Euro")}
        {betrag("hinzurechnung", "Hinzurechnung im Monat in Euro")}
        {betrag("hinzurechnungJahr", "Hinzurechnung im Jahr in Euro")}
        {person.privat && (
          <>
            {betrag("pkvBasisbeitrag", "Basisbeitrag im Monat in Euro", "Private Kranken- und Pflegeversicherung, für die Lohnsteuer")}
            {betrag("pkvBeitragKv", "Beitrag zur Krankenversicherung in Euro", "Für den Zuschuss der Firma")}
            {betrag("pkvBeitragPv", "Beitrag zur Pflegeversicherung in Euro", "Für den Zuschuss der Firma")}
          </>
        )}
      </div>
    </Rahmen>
  );
}

export function ElstamDialog({ art, ...props }: DialogProps & { art: ElstamDialogArt }) {
  if (art === "anmeldung") return <Anmeldung {...props} />;
  return art === "abruf" ? <Abruf {...props} /> : <Abmeldung {...props} />;
}
