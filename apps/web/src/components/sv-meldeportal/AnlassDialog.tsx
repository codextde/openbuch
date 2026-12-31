import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getSvMeldeportal, loescheAnlassFn, saveAnlassFn } from "../../server/functions/sv-meldungen.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";
import { ANLASS_ARTEN, anlassFehler, type AnlassTexte, type AnlassWahl } from "./anlass.ts";

type Daten = Awaited<ReturnType<typeof getSvMeldeportal>>;
export type Anlass = Daten["anlaesse"][number];

export function AnlassDialog({ mitarbeiter, anlass, onClose }: { mitarbeiter: Daten["mitarbeiter"]; anlass: Anlass | null; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveAnlassFn);
  const loeschen = useServerFn(loescheAnlassFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState<AnlassTexte>({
    employeeId: anlass?.employeeId ?? (mitarbeiter.length === 1 ? mitarbeiter[0]!.id : ""),
    art: anlass && anlass.art !== "insolvenz" ? anlass.art : "leistung",
    von: anlass?.von ?? "",
    bis: anlass?.bis ?? "",
    arbeitet: anlass?.angaben.arbeitet ?? false,
    staat: anlass?.angaben.staat ?? "",
    stelle: anlass?.angaben.stelle ?? "",
    anschrift: anlass?.angaben.anschrift ?? "",
  });
  const set = (teil: Partial<AnlassTexte>) => setT((alt) => ({ ...alt, ...teil }));
  const pruefung = useSubmitCheck(anlassFehler(t), { feldregeln: true });
  const art = ANLASS_ARTEN[t.art];
  const fertig = async () => {
    await router.invalidate({ sync: true });
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    void run(async () => {
      await speichern({ data: { ...t, id: anlass?.id ?? null, bis: t.bis || null } });
      await fertig();
    });
  }
  const text = (key: "staat" | "stelle" | "anschrift") => ({ value: t[key], onChange: (e: { target: { value: string } }) => set({ [key]: e.target.value }) });

  return (
    <FormDialog open title={anlass ? "Anlass ändern" : "Anlass eintragen"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Person" error={pruefung.error("employeeId")}>
          {(control) => (
            <Select
              {...control}
              value={t.employeeId || null}
              options={mitarbeiter.map((m) => ({ value: m.id, label: m.name }))}
              onChange={(employeeId) => set({ employeeId })}
            />
          )}
        </Field>
        <Field label="Anlass" hint={art.hilfe}>
          {(control) => (
            <Select
              {...control}
              value={t.art}
              options={(Object.keys(ANLASS_ARTEN) as AnlassWahl[])
                .filter((value) => (value as string) !== "insolvenz")
                .map((value) => ({ value, label: ANLASS_ARTEN[value].name }))}
              onChange={(neu) => set({ art: neu as AnlassWahl })}
            />
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label={art.von} error={pruefung.error("von")}>
            {(control) => <DatumFeld {...control} value={t.von} onChange={(von) => set({ von })} />}
          </Field>
          {t.art !== "systemwechsel" && (
            <Field label={t.art === "a1" ? "Letzter Tag" : "Letzter Tag (leer, solange offen)"} error={pruefung.error("bis")}>
              {(control) => <DatumFeld {...control} value={t.bis} onChange={(bis) => set({ bis })} />}
            </Field>
          )}
        </div>
        {t.art === "elternzeit" && (
          <label className="checkbox">
            <input type="checkbox" checked={t.arbeitet} onChange={(e) => set({ arbeitet: e.target.checked })} />
            Arbeitet in der Zeit mehr als geringfügig in diesem Betrieb
          </label>
        )}
        {t.art === "a1" && (
          <>
            <Field label="Staat" error={pruefung.error("staat")}>
              {(control) => <input {...control} {...text("staat")} maxLength={100} autoComplete="off" />}
            </Field>
            <Field label="Name der Stelle im Ausland">{(control) => <input {...control} {...text("stelle")} maxLength={200} autoComplete="off" />}</Field>
            <Field label="Anschrift der Stelle">{(control) => <input {...control} {...text("anschrift")} maxLength={200} autoComplete="off" />}</Field>
          </>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          {anlass && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await loeschen({ data: { id: anlass.id } });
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
