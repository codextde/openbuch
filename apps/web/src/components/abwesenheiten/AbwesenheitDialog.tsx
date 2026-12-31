import { ABWESENHEITSART_KEYS, ABWESENHEITSARTEN, type AbwesenheitsartKey, mitHalbenTagen } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheAbwesenheitFn, saveAbwesenheitFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { type Eintrag, type Felder, mitAngaben, type Stand } from "./angaben.ts";
import { AngabenFelder, GeburtFelder } from "./AngabenFelder.tsx";
import { zeitText } from "./kalender.ts";

const LEER: Felder = {
  art: "urlaub",
  von: "",
  bis: null,
  halbErster: false,
  halbLetzter: false,
  bescheinigungAb: null,
  folgtAuf: null,
  arbeitet: false,
  notiz: "",
  angaben: {},
};

/** Krankheiten vor dem Tag, die dieselbe sein können */
function fruehere(eintraege: readonly Eintrag[], eigene: string | null, von: string): Eintrag[] {
  return eintraege.filter((e) => e.art === "krank" && e.id !== eigene && (von === "" || e.von < von)).slice(0, 12);
}

/** Wer abwesend sein kann, mit den bisherigen Einträgen, neueste zuerst */
export type DialogPerson = Pick<Stand["person"], "id" | "name" | "eintritt" | "austritt"> & { eintraege: readonly Eintrag[]; kinder: readonly string[] };

export function AbwesenheitDialog({
  personen,
  eintrag,
  onClose,
  onFertig,
}: {
  personen: readonly DialogPerson[];
  eintrag: Eintrag | null;
  onClose: () => void;
  /** Festgeschriebene Monate, in denen sich etwas ändert */
  onFertig: (zuKorrigieren: string[]) => void;
}) {
  const router = useRouter();
  const [speichern, loeschen] = [useServerFn(saveAbwesenheitFn), useServerFn(loescheAbwesenheitFn)];
  const { busy, notice, run } = useAction();
  const [wahl, setWahl] = useState(personen[0]!.id);
  const person = personen.find((p) => p.id === wahl) ?? personen[0]!;
  const [w, setW] = useState<Felder>(eintrag ?? LEER);
  const set = (teil: Partial<Felder>) => setW((alt) => ({ ...alt, ...teil }));
  const setze = (teil: Parameters<typeof mitAngaben>[1]) => setW((alt) => mitAngaben(alt, teil));
  const krank = w.art === "krank" || w.art === "krank_ohne_lohn";
  const halb = mitHalbenTagen(w.art);
  const davor = w.art === "krank" ? fruehere(person.eintraege, eintrag?.id ?? null, w.von) : [];
  const pruefung = useSubmitCheck({
    von: w.von ? (w.von < person.eintritt ? "Der Tag liegt vor dem Eintritt." : null) : "Wähle den ersten Tag.",
    bis: w.bis ? (w.bis < w.von ? "Der letzte Tag liegt vor dem ersten." : null) : halb ? "Wähle den letzten Tag." : null,
    attest: w.bescheinigungAb && w.bis && w.bescheinigungAb > w.bis ? "Das Attest beginnt nach dem letzten Tag." : null,
  });
  const fertig = async (r: { zuKorrigieren: string[] }) => {
    await router.invalidate({ sync: true });
    onFertig(r.zuKorrigieren);
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () =>
      fertig(
        await speichern({
          data: { ...w, folgtAuf: davor.some((d) => d.id === w.folgtAuf) ? w.folgtAuf : null, id: eintrag?.id ?? null, employeeId: person.id },
        }),
      ),
    );
  }
  return (
    <FormDialog open title={eintrag ? "Abwesenheit ändern" : "Abwesenheit eintragen"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        {personen.length > 1 && (
          <Field label="Wer">
            {(control) => (
              <select {...control} value={person.id} onChange={(e) => setWahl(e.target.value)}>
                {personen.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <Field label="Grund" hint={ABWESENHEITSARTEN[w.art].hilfe}>
          {(control) => (
            <select {...control} value={w.art} onChange={(e) => set({ art: e.target.value as AbwesenheitsartKey })}>
              {ABWESENHEITSART_KEYS.map((key) => (
                <option key={key} value={key}>
                  {ABWESENHEITSARTEN[key].label}
                </option>
              ))}
            </select>
          )}
        </Field>
        {w.art === "mutterschutz" && <GeburtFelder w={w} setze={setze} />}
        <div className="form-row cols-2">
          <Field label="Erster Tag" error={pruefung.error("von")}>
            {(control) => (
              <DatumFeld
                {...control}
                value={w.von}
                min={person.eintritt}
                max={person.austritt ?? undefined}
                onChange={(von) => set({ von, ...(halb && !w.bis ? { bis: von || null } : {}) })}
                required
              />
            )}
          </Field>
          <Field
            label={halb ? "Letzter Tag" : "Letzter Tag (optional)"}
            hint={halb ? undefined : "Leer, solange das Ende offen ist"}
            error={pruefung.error("bis")}
          >
            {(control) => (
              <DatumFeld {...control} value={w.bis ?? ""} min={w.von || person.eintritt} onChange={(bis) => set({ bis: bis || null })} required={halb} />
            )}
          </Field>
        </div>
        {halb && (
          <div className="actions">
            <label className="checkbox">
              <input type="checkbox" checked={w.halbErster} onChange={(e) => set({ halbErster: e.target.checked })} />
              {w.bis === w.von ? "Halber Tag" : "Erster Tag halb"}
            </label>
            {w.bis !== w.von && (
              <label className="checkbox">
                <input type="checkbox" checked={w.halbLetzter} onChange={(e) => set({ halbLetzter: e.target.checked })} />
                Letzter Tag halb
              </label>
            )}
          </div>
        )}
        {krank && (
          <Field
            label="Krankgeschrieben ab (optional)"
            hint="Erster Tag laut Attest oder elektronischer Meldung. Damit zählen Urlaubstage in dieser Zeit nicht (§ 9 BUrlG)"
            error={pruefung.error("attest")}
          >
            {(control) => <DatumFeld {...control} value={w.bescheinigungAb ?? ""} onChange={(tag) => set({ bescheinigungAb: tag || null })} />}
          </Field>
        )}
        {davor.length > 0 && (
          <Field label="Dieselbe Krankheit wie" hint="Dann zählen die sechs Wochen weiter. Ob es dieselbe ist, sagt dir die Krankenkasse, nicht die Diagnose">
            {(control) => (
              <select {...control} value={w.folgtAuf ?? ""} onChange={(e) => set({ folgtAuf: e.target.value || null })}>
                <option value="">Eine andere oder unbekannt</option>
                {davor.map((d) => (
                  <option key={d.id} value={d.id}>
                    {zeitText(d)}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {w.art === "elternzeit" && (
          <label className="checkbox">
            <input type="checkbox" checked={w.arbeitet} onChange={(e) => set({ arbeitet: e.target.checked })} />
            Arbeitet die ganze Zeit in Teilzeit bei euch
          </label>
        )}
        <AngabenFelder key={w.art} w={w} setze={setze} kinder={person.kinder} />
        <Field label="Notiz (optional)" hint={krank ? "Keine Diagnose: Die geht die Firma nichts an" : undefined}>
          {(control) => <input {...control} value={w.notiz} onChange={(e) => set({ notiz: e.target.value })} maxLength={200} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {eintrag && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() => void run(async () => fertig(await loeschen({ data: { id: eintrag.id, employeeId: person.id } })))}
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
