import { AUSLAND_ARTEN, type AuslandArt, laenderAuswahl } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getAusland, loescheAuslandFn, saveAuslandFn } from "../../server/functions/lohn-ausland.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";

type Daten = Awaited<ReturnType<typeof getAusland>>;
export type Eintrag = Daten["eintraege"][number];

const HILFE: Record<AuslandArt, string> = {
  wohnsitz: "Steuermerkmale wie sonst, meist Steuerklasse I. Keine Kirchensteuer, kein Jahresausgleich",
  schweiz: "Braucht die Ansässigkeitsbescheinigung Gre-1 oder Gre-2 der Schweizer Steuerbehörde für das Jahr",
  belgien: "Braucht die Bescheinigung deines Finanzamts mit der Minderung um 8 % für das Jahr. Nicht für Geschäftsführer einer GmbH",
  dba: "Braucht die Freistellungsbescheinigung deines Finanzamts, etwa für Grenzgänger aus Frankreich und Österreich",
  ate: "Braucht die Freistellungsbescheinigung deines Finanzamts für die Arbeit im Ausland",
};
const LAENDER = laenderAuswahl().map(({ code, name }) => ({ value: code, label: name }));
/** Der Eintrag gilt nur mit Wohnsitz in diesem Land */
const FESTES_LAND: Partial<Record<AuslandArt, string>> = { schweiz: "CH", belgien: "BE" };
const GRENZGAENGER = ["FR", "AT", "BE"];

export function AuslandDialog({ personen, eintrag, onClose }: { personen: Daten["personen"]; eintrag: Eintrag | null; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveAuslandFn);
  const loeschen = useServerFn(loescheAuslandFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState({
    employeeId: eintrag?.employeeId ?? "",
    art: eintrag?.art ?? ("wohnsitz" as AuslandArt),
    staat: eintrag?.staat ?? "",
    grenzgaenger: eintrag?.grenzgaenger ?? false,
    von: eintrag?.von ?? "",
    bis: eintrag?.bis ?? "",
    finanzamt: eintrag?.finanzamt ?? "",
    ausgestellt: eintrag?.ausgestellt ?? "",
    tage: String(eintrag?.nichtrueckkehrtage ?? 0),
    woche: String(eintrag?.tageJeWoche ?? 5),
    notiz: eintrag?.notiz ?? "",
  });
  const set = (teil: Partial<typeof t>) => setT((alt) => ({ ...alt, ...teil }));
  const vomFinanzamt = t.art === "dba" || t.art === "ate" || t.art === "belgien";
  const schweiz = t.art === "schweiz";
  const staat = FESTES_LAND[t.art] ?? t.staat;
  const bescheinigt = t.art !== "wohnsitz";
  const pruefung = useSubmitCheck(
    {
      employeeId: t.employeeId ? null : "Wähl die Person.",
      staat: staat ? null : "Wähl das Land.",
      von: t.von ? null : "Trag den ersten Tag ein.",
      bis: t.bis && t.bis < t.von ? "Der letzte Tag liegt vor dem ersten." : bescheinigt && !t.bis ? "Trag den letzten Tag ein." : null,
      ausgestellt: bescheinigt && !t.ausgestellt ? "Trag das Datum der Bescheinigung ein." : null,
      finanzamt: vomFinanzamt && !t.finanzamt.trim() ? "Trag das Finanzamt ein." : null,
      tage: !schweiz || /^\d{1,3}$/.test(t.tage) ? null : "Trag ganze Tage ein.",
      woche: !schweiz || /^[1-6]$/.test(t.woche) ? null : "Trag 1 bis 6 Tage ein.",
    },
    { feldregeln: true },
  );
  const fertig = async () => {
    await router.invalidate({ sync: true });
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check()) return;
    const { tage, woche, ...rest } = t;
    void run(async () => {
      await speichern({
        data: {
          ...rest,
          id: eintrag?.id ?? null,
          staat: staat as "CH",
          bis: t.bis || null,
          ausgestellt: bescheinigt ? t.ausgestellt || null : null,
          ...(schweiz ? { nichtrueckkehrtage: Number(tage), tageJeWoche: Number(woche) } : {}),
        },
      });
      await fertig();
    });
  }
  return (
    <FormDialog open title={eintrag ? "Eintrag ändern" : "Bezug zum Ausland eintragen"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field label="Person" error={pruefung.error("employeeId")}>
          {(control) => (
            <Select
              {...control}
              value={t.employeeId || null}
              options={personen.map((p) => ({ value: p.id, label: p.name }))}
              onChange={(employeeId) => set({ employeeId })}
              disabled={eintrag !== null}
            />
          )}
        </Field>
        <Field label="Lohnsteuer" hint={HILFE[t.art]}>
          {(control) => (
            <Select
              {...control}
              value={t.art}
              options={(Object.keys(AUSLAND_ARTEN) as AuslandArt[]).map((value) => ({ value, label: AUSLAND_ARTEN[value] }))}
              onChange={(art) => set({ art: art as AuslandArt })}
            />
          )}
        </Field>
        {!FESTES_LAND[t.art] && (
          <Field label="Wohnt in" error={pruefung.error("staat")}>
            {(control) => <Select {...control} value={t.staat || null} options={LAENDER} placeholder="Land wählen" onChange={(staat) => set({ staat })} />}
          </Field>
        )}
        {t.art === "dba" && GRENZGAENGER.includes(t.staat) && (
          <label className="checkbox">
            <input type="checkbox" checked={t.grenzgaenger} onChange={(e) => set({ grenzgaenger: e.target.checked })} />
            Grenzgänger: wohnt und arbeitet im Grenzgebiet und fährt in der Regel täglich heim
          </label>
        )}
        <div className="form-row cols-2">
          <Field label={bescheinigt ? "Bescheinigung gilt ab" : "Seit"} error={pruefung.error("von")}>
            {(control) => <DatumFeld {...control} value={t.von} onChange={(von) => set({ von })} />}
          </Field>
          <Field label={bescheinigt ? "Gilt bis" : "Bis (leer, solange offen)"} error={pruefung.error("bis")}>
            {(control) => <DatumFeld {...control} value={t.bis} onChange={(bis) => set({ bis })} />}
          </Field>
        </div>
        {bescheinigt && (
          <Field label="Datum der Bescheinigung" error={pruefung.error("ausgestellt")}>
            {(control) => <DatumFeld {...control} value={t.ausgestellt} onChange={(ausgestellt) => set({ ausgestellt })} />}
          </Field>
        )}
        {vomFinanzamt && (
          <Field label="Finanzamt" error={pruefung.error("finanzamt")}>
            {(control) => <input {...control} value={t.finanzamt} onChange={(e) => set({ finanzamt: e.target.value })} maxLength={120} autoComplete="off" />}
          </Field>
        )}
        {schweiz && (
          <div className="form-row cols-2">
            <Field label="Tage ohne Rückkehr im Jahr" hint="Nur aus beruflichen Gründen, etwa Dienstreisen mit Übernachtung" error={pruefung.error("tage")}>
              {(control) => <input {...control} inputMode="numeric" value={t.tage} onChange={(e) => set({ tage: e.target.value })} />}
            </Field>
            <Field label="Arbeitstage je Woche" error={pruefung.error("woche")}>
              {(control) => <input {...control} inputMode="numeric" value={t.woche} onChange={(e) => set({ woche: e.target.value })} />}
            </Field>
          </div>
        )}
        <Field label="Notiz (optional)">
          {(control) => <input {...control} value={t.notiz} onChange={(e) => set({ notiz: e.target.value })} maxLength={500} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {eintrag && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await loeschen({ data: eintrag.id });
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
