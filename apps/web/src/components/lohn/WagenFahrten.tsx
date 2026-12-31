import { EINZELBEWERTUNG_FAHRTEN, type LohnDienstwagen, monatsgrenzen } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useId, useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { saveDienstwagenFahrtenFn } from "../../server/functions/lohn-fahrzeuge.ts";
import type { getLohn } from "../../server/functions/lohn.ts";
import { Field } from "../Field.tsx";
import { FieldGroup } from "../FieldGroup.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { WOCHENTAGE } from "./mitarbeiter-zusatz.ts";

/*
 * Fahrten mit dem Dienstwagen auf der Lohnseite: die Tage mit einem Weg zur Arbeit, beim Fahrtenbuch die Kilometer des Monats. Erst mit
 * einem Eintrag wird der Monat abgerechnet; „keine Fahrten“ ist auch einer.
 */

type FahrtenStand = NonNullable<Awaited<ReturnType<typeof getLohn>>["monat"]["zeilen"][number]["fahrten"]>;

const wochentag = (jahr: number, monat: number, tag: number) => (new Date(Date.UTC(jahr, monat - 1, tag)).getUTCDay() + 6) % 7;
const kilometer = (text: string): number | null => (text.trim() === "" ? 0 : /^\d{1,5}$/.test(text.trim()) ? Number(text) : null);

export function WagenFahrten({
  person,
  jahr,
  monat,
  wagen,
  stand,
  arbeitszeit,
  gesperrt,
}: {
  person: { id: string; name: string };
  jahr: number;
  monat: number;
  wagen: LohnDienstwagen;
  stand: FahrtenStand;
  arbeitszeit: readonly number[];
  /** Der Monat ist festgeschrieben */
  gesperrt: boolean;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveDienstwagenFahrtenFn);
  const { busy, notice, setNotice, run } = useAction();
  const { eintrag, art, vorher } = stand;
  const [tage, setTage] = useState<readonly number[]>(eintrag?.tage ?? []);
  const [km, setKm] = useState({ privat: eintrag ? String(eintrag.kmPrivat) : "", wege: eintrag ? String(eintrag.kmWege) : "" });
  const headingId = useId();
  const buch = art === "fahrtenbuch";
  const mitTagen = !buch || wagen.zusatz?.pauschal15 === true;
  const letzter = Number(monatsgrenzen(jahr, monat).letzter.slice(8));
  const datum = (t: number) => `${jahr}-${String(monat).padStart(2, "0")}-${String(t).padStart(2, "0")}`;
  const moeglich = Array.from({ length: letzter }, (_, i) => i + 1).filter((t) => datum(t) >= wagen.ab && (wagen.bis === null || datum(t) <= wagen.bis));
  const woche = arbeitszeit.some((n) => n > 0) ? arbeitszeit : [1, 1, 1, 1, 1, 0, 0];
  const zusammen = vorher + tage.length;
  const [kmPrivat, kmWege] = [kilometer(km.privat), kilometer(km.wege)];

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (kmPrivat === null || kmWege === null) {
      setNotice({ tone: "danger", text: "Trag die Kilometer als ganze Zahl ein." });
      return;
    }
    void run(async () => {
      await speichern({ data: { employeeId: person.id, year: jahr, month: monat, tage: mitTagen ? [...tage] : [], kmPrivat, kmWege } });
      await router.invalidate();
    }, "Fahrten gespeichert.");
  }

  if (gesperrt) {
    return (
      <p className="small muted" style={{ margin: 0 }}>
        Dienstwagen:{" "}
        {buch
          ? `${eintrag?.kmPrivat ?? 0} km privat und ${eintrag?.kmWege ?? 0} km zur Arbeit`
          : `${eintrag?.tage.length ?? 0} Tage mit einer Fahrt zur Arbeit`}
      </p>
    );
  }
  return (
    <form className="stack" style={{ gap: 10 }} noValidate onSubmit={absenden} aria-labelledby={headingId}>
      <h3 id={headingId} style={{ margin: 0 }}>
        Fahrten mit dem Dienstwagen
      </h3>
      {buch && (
        <div className="form-row cols-2">
          <Field label="Private Kilometer" hint="Laut Fahrtenbuch">
            {(control) => <input {...control} value={km.privat} inputMode="numeric" onChange={(e) => setKm({ ...km, privat: e.target.value })} />}
          </Field>
          <Field label="Kilometer zur Arbeit" hint="Hin und zurück, laut Fahrtenbuch">
            {(control) => <input {...control} value={km.wege} inputMode="numeric" onChange={(e) => setKm({ ...km, wege: e.target.value })} />}
          </Field>
        </div>
      )}
      {mitTagen && (
        <>
          <FieldGroup id={`${headingId}-tage`} label="Tage mit einer Fahrt zur Arbeit">
            <div className="tage-wahl">
              {moeglich.map((t) => (
                <label key={t} className="checkbox">
                  <input
                    type="checkbox"
                    checked={tage.includes(t)}
                    onChange={(e) => setTage(e.target.checked ? [...tage, t].sort((a, b) => a - b) : tage.filter((x) => x !== t))}
                  />
                  {WOCHENTAGE[wochentag(jahr, monat, t)]} {t}.
                </label>
              ))}
            </div>
          </FieldGroup>
          <div className="actions">
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTage(moeglich.filter((t) => (woche[wochentag(jahr, monat, t)] ?? 0) > 0))}>
              Alle Arbeitstage
            </button>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setTage([])}>
              Keine
            </button>
          </div>
          <p className="field-hint" style={{ margin: 0 }} aria-live="polite">
            {tage.length} im Monat, {zusammen} im Jahr
            {!buch && zusammen > EINZELBEWERTUNG_FAHRTEN && `; davon zählen ${EINZELBEWERTUNG_FAHRTEN}`}.
            {!buch && " Die Person nennt dir die Tage jeden Monat schriftlich, die Erklärung gehört zum Lohnkonto."}
          </p>
        </>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-sm" disabled={busy}>
          {eintrag ? "Fahrten ändern" : "Fahrten speichern"}
          <span className="visually-hidden">: {person.name}</span>
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
