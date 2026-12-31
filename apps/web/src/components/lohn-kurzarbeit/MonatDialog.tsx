import { amountError, formatDecimal, parseEuro } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { loescheKurzarbeitMonatFn, saveKurzarbeitMonatFn } from "../../server/functions/lohn-kurzarbeit.ts";
import { Field } from "../Field.tsx";
import { FormDialog } from "../FormDialog.tsx";
import { stundenLesen, stundenText } from "../lohn/bezug.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { type AusfallEinheit, ausfallLesen } from "./ausfall.ts";
import type { KurzarbeitDaten } from "./ZeitraumDialog.tsx";

export type KurzarbeitMonat = KurzarbeitDaten["monate"][number];
export type Person = KurzarbeitMonat["personen"][number];

const euro = (n: number | null | undefined) => (n ? formatDecimal(n) : "");
const stunden = (n: number | undefined) => (n ? stundenText(n) : "");

/** Ausfall einer Person im Monat; Lohn, Kurzarbeitergeld und Beiträge rechnet die Abrechnung daraus */
export function MonatDialog({
  kurzarbeitId,
  monat,
  monatsname,
  person,
  onClose,
}: {
  kurzarbeitId: string;
  monat: string;
  monatsname: string;
  person: Person;
  onClose: () => void;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveKurzarbeitMonatFn);
  const loeschen = useServerFn(loescheKurzarbeitMonatFn);
  const { busy, notice, run } = useAction();
  const e = person.eintrag;
  const [t, setT] = useState({
    sollStunden: stunden(e?.sollStunden ?? person.stunden.soll),
    ausfall: stunden(e?.ausfall),
    einheit: "stunden" as AusfallEinheit,
    feiertag: stunden(e?.feiertag),
    krank: stunden(e?.krank),
    soll: euro(e?.soll),
    istZusatz: euro(e?.istZusatz),
    erhoeht: e?.erhoeht ?? false,
    ohneSteuer: e?.ohneSteuer ?? false,
    vermerk: e?.vermerk ?? "",
  });
  const set = (teil: Partial<typeof t>) => setT((alt) => ({ ...alt, ...teil }));
  const [sollStunden, krank, feiertag] = [stundenLesen(t.sollStunden), stundenLesen(t.krank), stundenLesen(t.feiertag)];
  const ausfall = ausfallLesen(t.ausfall, t.einheit, (sollStunden ?? 0) - person.stunden.voll);
  const [soll, istZusatz] = [parseEuro(t.soll), parseEuro(t.istZusatz)];
  const mitKrank = person.stunden.vorherKrank || (e?.krank ?? 0) > 0;
  const pruefung = useSubmitCheck(
    {
      sollStunden: sollStunden ? null : "Trag die Arbeitsstunden des Monats ein.",
      ausfall:
        (t.ausfall && !ausfall) || (!ausfall && !krank)
          ? t.einheit === "prozent"
            ? "Trag den Ausfall in Prozent ein, höchstens 100."
            : "Trag die ausgefallenen Stunden ein, etwa 40 oder 38,5."
          : null,
      feiertag: t.feiertag && !feiertag ? "Trag Stunden ein, etwa 8." : null,
      krank: t.krank && !krank ? "Trag Stunden ein, etwa 16." : null,
      soll: t.soll && !soll ? amountError() : null,
      istZusatz: t.istZusatz && !istZusatz ? amountError() : null,
    },
    { feldregeln: true },
  );
  const fertig = async () => {
    await router.invalidate({ sync: true });
    onClose();
  };
  function absenden(event: FormEvent) {
    event.preventDefault();
    if (!pruefung.check() || !sollStunden) return;
    void run(async () => {
      await speichern({
        data: {
          kurzarbeitId,
          employeeId: person.id,
          monat,
          sollStunden,
          ausfall: ausfall ?? 0,
          krank: krank ?? 0,
          feiertag: feiertag ?? 0,
          soll,
          istZusatz: istZusatz ?? 0,
          erhoeht: t.erhoeht && !person.kinderfreibetrag,
          ohneSteuer: t.ohneSteuer && person.wohntImAusland,
          vermerk: t.vermerk,
        },
      });
      await fertig();
    });
  }
  return (
    <FormDialog open title={`Kurzarbeit ${monatsname}: ${person.name}`} onClose={onClose} gesperrt={busy}>
      <form ref={pruefung.form} noValidate onSubmit={absenden} className="stack">
        <div className="form-row cols-2">
          <Field
            label="Arbeitsstunden ohne den Ausfall"
            hint="Nach der vereinbarten Arbeitszeit, mit Feiertagen und Urlaub"
            error={pruefung.error("sollStunden")}
          >
            {(control) => <input {...control} inputMode="decimal" value={t.sollStunden} onChange={(x) => set({ sollStunden: x.target.value })} />}
          </Field>
          <Field
            label="Ausfall"
            hint={
              t.einheit === "prozent" && ausfall
                ? `Das sind ${stundenText(ausfall)} Stunden`
                : person.stunden.voll > 0
                  ? `Ohne ${stundenText(person.stunden.voll)} Std. Feiertag und Urlaub, die zahlst du voll`
                  : "Ohne Feiertage und Urlaub, die zahlst du voll"
            }
            error={pruefung.error("ausfall")}
          >
            {(control) => (
              <span className="feld-mit-einheit">
                <input {...control} inputMode="decimal" value={t.ausfall} onChange={(x) => set({ ausfall: x.target.value })} />
                <select
                  aria-label="Einheit des Ausfalls"
                  style={{ width: "auto" }}
                  value={t.einheit}
                  onChange={(x) => set({ einheit: x.target.value as AusfallEinheit })}
                >
                  <option value="stunden">Stunden</option>
                  <option value="prozent">Prozent</option>
                </select>
              </span>
            )}
          </Field>
        </div>
        {(person.stunden.feiertag > 0 || (e?.feiertag ?? 0) > 0) && (
          <Field
            label="Feiertag mit Lohn in Höhe des Kurzarbeitergeldes, Stunden (optional)"
            hint={`Nur für Feiertage, an denen auch ohne sie Kurzarbeit wäre, in diesem Monat höchstens ${stundenText(person.stunden.feiertag)} Stunden. Leer zahlst du den vollen Lohn.`}
            error={pruefung.error("feiertag")}
          >
            {(control) => <input {...control} inputMode="decimal" value={t.feiertag} onChange={(x) => set({ feiertag: x.target.value })} />}
          </Field>
        )}
        {mitKrank && (
          <Field
            label="Weitere Ausfallstunden mit Krankengeld"
            hint="Schon vor der Kurzarbeit krank: Für Stunden, die an kranken Tagen ausfallen, zahlst du Krankengeld in gleicher Höhe, das die Krankenkasse erstattet"
            error={pruefung.error("krank")}
          >
            {(control) => <input {...control} inputMode="decimal" value={t.krank} onChange={(x) => set({ krank: x.target.value })} />}
          </Field>
        )}
        {person.kinderfreibetrag ? (
          <p className="small" style={{ margin: 0 }}>
            Mit Kinderfreibetrag gilt der erhöhte Satz von 67 %.
          </p>
        ) : (
          <label className="checkbox">
            <input type="checkbox" checked={t.erhoeht} onChange={(x) => set({ erhoeht: x.target.checked })} />
            Bescheinigung der Agentur für Arbeit über den erhöhten Satz (67 % statt 60 %) liegt vor
          </label>
        )}
        {person.wohntImAusland && (
          <label className="checkbox">
            <input type="checkbox" checked={t.ohneSteuer} onChange={(x) => set({ ohneSteuer: x.target.checked })} />
            Der Wohnsitzstaat besteuert das Kurzarbeitergeld selbst, etwa Frankreich
          </label>
        )}
        <div className="form-row cols-2">
          <Field
            label="Lohn ohne den Ausfall (optional)"
            hint="Nur bei schwankendem Lohn: Durchschnitt der drei Monate vor der Kurzarbeit"
            error={pruefung.error("soll")}
          >
            {(control) => <input {...control} inputMode="decimal" value={t.soll} onChange={(x) => set({ soll: x.target.value })} />}
          </Field>
          <Field
            label="Anzurechnender Lohn (optional)"
            hint="Neue Nebentätigkeit seit der Kurzarbeit oder Lohn, der aus anderen Gründen fehlt"
            error={pruefung.error("istZusatz")}
          >
            {(control) => <input {...control} inputMode="decimal" value={t.istZusatz} onChange={(x) => set({ istZusatz: x.target.value })} />}
          </Field>
        </div>
        <Field label="Vermerk für die Liste (optional)" hint="Etwa der Tag der Einstellung im Monat">
          {(control) => <input {...control} value={t.vermerk} onChange={(x) => set({ vermerk: x.target.value })} maxLength={200} autoComplete="off" />}
        </Field>
        <NoticeBanner notice={notice} />
        <div className="actions">
          {e && (
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await loeschen({ data: { employeeId: person.id, monat } });
                  await fertig();
                })
              }
            >
              Keine Kurzarbeit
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
