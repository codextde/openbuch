import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getKurzarbeit, loescheKurzarbeitFn, saveKurzarbeitFn } from "../../server/functions/lohn-kurzarbeit.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { MonthPicker } from "../MonthPicker.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";

export type KurzarbeitDaten = Awaited<ReturnType<typeof getKurzarbeit>>;
export type Zeitraum = KurzarbeitDaten["zeitraeume"][number];

export const GRUNDLAGE = {
  tarif: "Tarifvertrag",
  betrieb: "Betriebsvereinbarung mit dem Betriebsrat",
  einzeln: "Zustimmung jeder einzelnen Person",
} as const satisfies Record<Zeitraum["grundlage"], string>;

export function ZeitraumDialog({ zeitraum, monat, onClose }: { zeitraum: Zeitraum | null; monat: string; onClose: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveKurzarbeitFn);
  const loeschen = useServerFn(loescheKurzarbeitFn);
  const { busy, notice, run } = useAction();
  const [t, setT] = useState({
    abteilung: zeitraum?.abteilung ?? "",
    beschaeftigte: zeitraum?.beschaeftigte ? String(zeitraum.beschaeftigte) : "",
    grundlage: zeitraum?.grundlage ?? null,
    von: zeitraum?.von.slice(0, 7) ?? monat,
    bis: zeitraum?.bis?.slice(0, 7) ?? "",
    angezeigtAm: zeitraum?.angezeigtAm ?? "",
    bescheidAm: zeitraum?.bescheidAm ?? "",
    kugNummer: zeitraum?.kugNummer ?? "",
    ausfallNummer: zeitraum?.ausfallNummer ?? "",
    notiz: zeitraum?.notiz ?? "",
  });
  const set = (teil: Partial<typeof t>) => setT((alt) => ({ ...alt, ...teil }));
  const pruefung = useSubmitCheck(
    {
      grundlage: t.grundlage ? null : "Wähl, worauf sich die Kurzarbeit stützt.",
      beschaeftigte: t.beschaeftigte && !/^[1-9]\d{0,4}$/.test(t.beschaeftigte) ? "Trag eine ganze Zahl ein." : null,
      von: !t.von
        ? "Wähl den ersten Monat."
        : t.angezeigtAm && t.angezeigtAm.slice(0, 7) > t.von
          ? "Kurzarbeitergeld gibt es frühestens ab dem Monat, in dem die Anzeige eingegangen ist."
          : null,
      bis: t.bis && t.bis < t.von ? "Der letzte Monat liegt vor dem ersten." : null,
      angezeigtAm: t.bescheidAm && !t.angezeigtAm ? "Trag auch den Tag der Anzeige ein." : null,
      bescheidAm: t.bescheidAm && t.angezeigtAm && t.bescheidAm < t.angezeigtAm ? "Der Bescheid liegt vor der Anzeige." : null,
      kugNummer: /^(K\d{8})?$/i.test(t.kugNummer.trim()) ? null : "K und acht Ziffern, etwa K12345678.",
    },
    { feldregeln: true },
  );
  const fertig = async () => {
    await router.invalidate({ sync: true });
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check() || !t.grundlage) return;
    const { grundlage } = t;
    void run(async () => {
      await speichern({
        data: {
          ...t,
          id: zeitraum?.id ?? null,
          grundlage,
          beschaeftigte: t.beschaeftigte ? Number(t.beschaeftigte) : null,
          bis: t.bis || null,
          angezeigtAm: t.angezeigtAm || null,
          bescheidAm: t.bescheidAm || null,
        },
      });
      await fertig();
    });
  }
  return (
    <FormDialog open title={zeitraum ? "Kurzarbeit ändern" : "Kurzarbeit einrichten"} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <Field
          label="Grundlage"
          hint="Ohne eine davon darfst du die Arbeitszeit nicht kürzen. Hat der Betrieb einen Betriebsrat, muss er zustimmen"
          error={pruefung.error("grundlage")}
        >
          {(control) => (
            <Select
              {...control}
              value={t.grundlage}
              options={(Object.keys(GRUNDLAGE) as Zeitraum["grundlage"][]).map((value) => ({ value, label: GRUNDLAGE[value] }))}
              onChange={(grundlage) => set({ grundlage: grundlage as Zeitraum["grundlage"] })}
            />
          )}
        </Field>
        <div className="form-row cols-2">
          <Field label="Erster Monat" error={pruefung.error("von")}>
            {(control) => <MonthPicker {...control} value={t.von} onChange={(von) => set({ von })} />}
          </Field>
          <Field label="Letzter Monat (leer, solange offen)" error={pruefung.error("bis")}>
            {(control) => <MonthPicker {...control} value={t.bis} min={t.von || undefined} onChange={(bis) => set({ bis })} />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Abteilung (leer für den ganzen Betrieb)">
            {(control) => <input {...control} value={t.abteilung} onChange={(e) => set({ abteilung: e.target.value })} maxLength={100} autoComplete="off" />}
          </Field>
          {t.abteilung.trim() && (
            <Field label="Beschäftigte der Abteilung" hint="Ohne Auszubildende" error={pruefung.error("beschaeftigte")}>
              {(control) => <input {...control} inputMode="numeric" value={t.beschaeftigte} onChange={(e) => set({ beschaeftigte: e.target.value })} />}
            </Field>
          )}
        </div>
        <div className="form-row cols-2">
          <Field label="Anzeige eingegangen am" hint="Tag, an dem die Agentur für Arbeit sie bekommen hat" error={pruefung.error("angezeigtAm")}>
            {(control) => <DatumFeld {...control} value={t.angezeigtAm} onChange={(angezeigtAm) => set({ angezeigtAm })} />}
          </Field>
          <Field label="Bescheid vom" error={pruefung.error("bescheidAm")}>
            {(control) => <DatumFeld {...control} value={t.bescheidAm} onChange={(bescheidAm) => set({ bescheidAm })} />}
          </Field>
        </div>
        <div className="form-row cols-2">
          <Field label="Kug-Nummer" hint="Steht im Bescheid, etwa K12345678" error={pruefung.error("kugNummer")}>
            {(control) => <input {...control} value={t.kugNummer} onChange={(e) => set({ kugNummer: e.target.value })} maxLength={9} autoComplete="off" />}
          </Field>
          <Field label="Arbeitsausfall-Nummer" hint="Steht im Bescheid, etwa AA-1">
            {(control) => (
              <input {...control} value={t.ausfallNummer} onChange={(e) => set({ ausfallNummer: e.target.value })} maxLength={20} autoComplete="off" />
            )}
          </Field>
        </div>
        <Field label="Notiz (optional)">
          {(control) => <input {...control} value={t.notiz} onChange={(e) => set({ notiz: e.target.value })} maxLength={500} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {zeitraum && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await loeschen({ data: zeitraum.id });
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
