import {
  beitragsfreiNachAustritt,
  type Cents,
  formatDecimal,
  formatEuro,
  istStundenlohn,
  jahrNachAustritt,
  kalenderjahr,
  LOHN_INTERVALLE,
  LOHNART_GRUPPEN,
  type LohnartGruppe,
  type LohnIntervall,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { formatMonthLabel } from "../../lib/month-picker.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheLohnangabeFn, saveLohnangabeFn } from "../../server/functions/lohnbezuege.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";
import { Betragsrechner } from "./Betragsrechner.tsx";
import { type Bezug, type BezugFragen, bezugLesen, bezugTexte, type Lohnart, satzVorgabe, type Stundensaetze } from "./bezug.ts";
import { UnpfaendbarFeld } from "./UnpfaendbarFeld.tsx";

export interface BezugPerson extends Stundensaetze {
  id: string;
  name: string;
  /** Lohn nach den Steuermerkmalen, nicht pauschal besteuert */
  nachElstam: boolean;
  /** Hat eine Pfändung: Dann lässt sich ein Bezug als unpfändbar kennzeichnen */
  gepfaendet: boolean;
  eintritt: string;
  austritt: string | null;
  stundenlohn: Cents | null;
}

export const lohnartGruppen = (arten: readonly Lohnart[], person: Pick<BezugPerson, "stundenlohn">, gewaehlt: string) =>
  (Object.keys(LOHNART_GRUPPEN) as LohnartGruppe[]).map((gruppe) => ({
    title: LOHNART_GRUPPEN[gruppe],
    options: arten
      .filter((a) => a.gruppe === gruppe && (a.key === gewaehlt || (!a.archiviert && (!istStundenlohn(a.key) || person.stundenlohn !== null))))
      .map((a) => ({ value: a.key, label: a.name })),
  }));

/** Dialog für einen Bezug oder Abzug; `bezug` null legt einen neuen an, `monat` ist der Beginn */
export function BezugDialog({
  person,
  arten,
  bezug,
  monat,
  lohnart,
  monatWaehlbar = false,
  onClose,
}: {
  person: BezugPerson;
  arten: readonly Lohnart[];
  bezug: Bezug | null;
  monat: string;
  lohnart: string;
  /** Auf der Seite der Person: den Beginn selbst wählen */
  monatWaehlbar?: boolean;
  onClose: () => void;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveLohnangabeFn);
  const loeschen = useServerFn(loescheLohnangabeFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState(() => bezugTexte(bezug, monat, lohnart));
  const set = (teil: Partial<typeof t>) => setT((alt) => ({ ...alt, ...teil }));
  const art = arten.find((a) => a.key === t.lohnart);
  // Die Steuer auf Einmaliges hängt am Lohn davor im Jahr des Eintritts (§ 39b Abs. 3 EStG) und am Lohn nach dem Austritt (R 39b.6 Abs. 3 LStR)
  const jahr = kalenderjahr(`${t.von}-01`);
  const jahrDanach = jahrNachAustritt(person.austritt, jahr);
  const nachMerkmalen = person.nachElstam || beitragsfreiNachAustritt(person.austritt, jahr, Number(t.von.slice(5, 7)));
  const einmalig = nachMerkmalen && (art?.basis === "einmalig" || art?.basis === "pauschal30");
  const fragen: BezugFragen = {
    vorarbeitgeber: einmalig && person.eintritt >= `${jahr}-02-01` && !jahrDanach,
    nachAustritt: einmalig && person.austritt !== null && person.austritt < `${t.von}-01`,
  };
  const { werte, fehler } = bezugLesen(t, art, fragen);
  const pruefung = useSubmitCheck(fehler);
  const error = pruefung.error;
  const satz = satzVorgabe(art, person);

  const fertig = async () => {
    await router.invalidate({ sync: true });
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { ...werte, id: bezug?.id ?? null, employeeId: person.id } });
      await fertig();
    });
  }

  return (
    <FormDialog open title={bezug ? "Bezug oder Abzug ändern" : "Bezug oder Abzug"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <p className="small muted" style={{ margin: 0 }}>
          {monatWaehlbar ? person.name : `${person.name}, ${formatMonthLabel(t.von)}`}
        </p>
        <Field label="Lohnart" hint={art?.hilfe ?? art?.grundlage} error={error("lohnart")}>
          {(control) => (
            <Select {...control} value={t.lohnart || null} groups={lohnartGruppen(arten, person, t.lohnart)} onChange={(key) => set({ lohnart: key })} />
          )}
        </Field>
        {art?.stunden ? (
          <div className="form-row cols-2">
            <Field label="Stunden" error={error("menge")}>
              {(control) => <input {...control} value={t.menge} onChange={(e) => set({ menge: e.target.value })} inputMode="decimal" autoComplete="off" />}
            </Field>
            <Field label="Satz je Stunde in Euro" hint={satz === null ? "Laut Vertrag" : `Leer lassen für ${formatEuro(satz)}`} error={error("satz")}>
              {(control) => <input {...control} value={t.satz} onChange={(e) => set({ satz: e.target.value })} inputMode="decimal" autoComplete="off" />}
            </Field>
          </div>
        ) : (
          <>
            {art?.rechner && (
              <Betragsrechner
                key={art.key}
                art={art.rechner}
                jahr={jahr}
                setze={({ betrag, bezeichnung }) => set({ betrag: formatDecimal(betrag), bezeichnung })}
              />
            )}
            <Field label="Betrag in Euro" error={error("betrag")}>
              {(control) => <input {...control} value={t.betrag} onChange={(e) => set({ betrag: e.target.value })} inputMode="decimal" placeholder="0,00" />}
            </Field>
          </>
        )}
        <Field label="Bezeichnung auf der Abrechnung (optional)">
          {(control) => (
            <input
              {...control}
              value={t.bezeichnung}
              onChange={(e) => set({ bezeichnung: e.target.value })}
              maxLength={100}
              placeholder={art?.name ?? ""}
              autoComplete="off"
            />
          )}
        </Field>
        {fragen.vorarbeitgeber && (
          <Field
            label={`Lohn früherer Arbeitgeber ${jahr} in Euro`}
            hint="Aus der Lohnsteuerbescheinigung, 0 ohne früheren Arbeitgeber. Leer lassen, wenn schon eingetragen"
            error={error("vorarbeitgeber")}
          >
            {(control) => <input {...control} value={t.vorarbeitgeber} onChange={(e) => set({ vorarbeitgeber: e.target.value })} inputMode="decimal" />}
          </Field>
        )}
        {fragen.nachAustritt && (
          <Field
            label={`Lohn bei anderen Arbeitgebern ${jahr}${jahrDanach ? "" : " nach dem Austritt"} in Euro`}
            hint={`Was die Person voraussichtlich bis Dezember verdient, nach ihrer Angabe; 0 ohne weiteren Lohn, etwa in der Rente. ${jahrDanach ? "Leer lassen, wenn schon eingetragen" : "Leer: OpenBuch rechnet den bisherigen Lohn aufs Jahr hoch"}`}
            error={error("nachAustritt")}
          >
            {(control) => <input {...control} value={t.nachAustritt} onChange={(e) => set({ nachAustritt: e.target.value })} inputMode="decimal" />}
          </Field>
        )}
        <div className="form-row cols-2">
          <Field label="Wie oft">
            {(control) => (
              <select {...control} value={t.intervall} onChange={(e) => set({ intervall: e.target.value as LohnIntervall })}>
                {(Object.keys(LOHN_INTERVALLE) as LohnIntervall[]).map((key) => (
                  <option key={key} value={key}>
                    {LOHN_INTERVALLE[key].label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {monatWaehlbar && (
            <Field label={t.intervall === "einmal" ? "Monat" : "Erster Monat"}>
              {(control) => <MonthPicker {...control} value={t.von} onChange={(von) => set({ von })} />}
            </Field>
          )}
          {t.intervall !== "einmal" && (
            <Field label="Letzter Monat (optional)" error={error("bis")}>
              {(control) => <MonthPicker {...control} value={t.bis} onChange={(bis) => set({ bis })} />}
            </Field>
          )}
        </div>
        <UnpfaendbarFeld art={art} gepfaendet={person.gepfaendet} wert={t.unpfaendbar} onChange={(unpfaendbar) => set({ unpfaendbar })} />
        <NoticeBanner notice={notice} />
        <div className="actions">
          {bezug && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await loeschen({ data: { id: bezug.id, employeeId: person.id } });
                  await fertig();
                })
              }
            >
              Löschen
            </button>
          )}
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
