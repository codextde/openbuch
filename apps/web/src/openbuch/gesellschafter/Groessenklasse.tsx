import { type Cents, formatEuro, GRENZEN, GROESSENKLASSEN } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { saveArbeitnehmerFn } from "../../server/functions/abschluss.ts";
import type { GroessenklasseStand } from "../../server/modules/jahreserklaerung/index.ts";

/** Größenklasse einer GmbH & Co. KG und was aus ihr folgt (§§ 264a, 267, 267a HGB) */
export function Groessenklasse({ stand }: { stand: GroessenklasseStand }) {
  const { jahr, vorjahr, klasse, year } = stand;
  const zeile = (titel: string, wert: (m: typeof jahr) => string, grenze: string) => (
    <tr>
      <th scope="row">{titel}</th>
      <td className="num">{wert(jahr)}</td>
      {vorjahr && <td className="num">{wert(vorjahr)}</td>}
      <td className="num">{grenze}</td>
    </tr>
  );
  const reihe = (titel: string, wert: (m: typeof jahr) => Cents, grenze: Cents) => zeile(titel, (m) => formatEuro(wert(m)), formatEuro(grenze));
  return (
    <section className="card stack" aria-labelledby="groesse-heading">
      <h2 id="groesse-heading" style={{ margin: 0 }}>
        Größenklasse
      </h2>
      <p style={{ margin: 0 }}>{folge(stand)}</p>
      <ScrollTable className="report-table">
        <thead>
          <tr>
            <th scope="col">Merkmal</th>
            <th scope="col" className="num">
              {year}
            </th>
            {vorjahr && (
              <th scope="col" className="num">
                {year - 1}
              </th>
            )}
            <th scope="col" className="num">
              Grenze Kleinstgesellschaft
            </th>
          </tr>
        </thead>
        <tbody>
          {reihe("Bilanzsumme ohne Fehlbetrag", (m) => m.bilanzsumme, GRENZEN.kleinst.bilanzsumme)}
          {reihe("Umsatzerlöse", (m) => m.umsatz, GRENZEN.kleinst.umsatz)}
          {stand.fragen.length > 0 &&
            zeile("Arbeitnehmer im Jahresdurchschnitt", (m) => m.arbeitnehmer?.toLocaleString("de-DE") ?? "offen", String(GRENZEN.kleinst.arbeitnehmer))}
        </tbody>
      </ScrollTable>
      {stand.fragen.length > 0 && <Arbeitnehmer key={year} stand={stand} />}
      <p className="small muted" style={{ margin: 0 }}>
        Haftet keine natürliche Person unbeschränkt, gelten die Regeln für Kapitalgesellschaften (§ 264a HGB). Eine Klasse wechselt erst, wenn zwei von drei
        Merkmalen an zwei Stichtagen in Folge über oder unter der Grenze liegen; das dritte sind {GRENZEN.kleinst.arbeitnehmer} Arbeitnehmer im
        Jahresdurchschnitt (§§ 267, 267a HGB).
        {klasse.wechsel && " Die beiden Jahre fallen verschieden aus, deshalb gilt noch die bisherige Klasse."}
      </p>
    </section>
  );
}

/** Bilanzsumme und Umsatz lassen die Klasse offen: Dann entscheidet die Zahl der Arbeitnehmer */
function Arbeitnehmer({ stand }: { stand: GroessenklasseStand }) {
  const router = useRouter();
  const speichern = useServerFn(saveArbeitnehmerFn);
  const { busy, notice, run } = useAction();
  const jahre = stand.fragen.map((year) => ({ year, zahl: (year === stand.year ? stand.jahr : stand.vorjahr)?.arbeitnehmer ?? null }));
  const [werte, setWerte] = useState<Record<number, string>>(Object.fromEntries(jahre.map(({ year, zahl }) => [year, zahl === null ? "" : String(zahl)])));
  const { form, error, check } = useSubmitCheck(
    Object.fromEntries(jahre.map(({ year }) => [String(year), /^\d{0,7}$/.test(werte[year]?.trim() ?? "") ? null : "Eine ganze Zahl eintragen, etwa 8."])),
  );
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: jahre.map(({ year }) => ({ year, arbeitnehmer: werte[year]?.trim() ? Number(werte[year]) : null })) });
      await router.invalidate({ sync: true });
    }, "Gespeichert.");
  }
  return (
    <form ref={form} noValidate onSubmit={onSubmit} className="stack" aria-label="Zahl der Arbeitnehmer">
      <NoticeBanner notice={notice} />
      <div className="form-row cols-2">
        {jahre.map(({ year }) => (
          <Field
            key={year}
            label={`Arbeitnehmer ${year}`}
            hint="Durchschnitt der Zahlen Ende März, Juni, September und Dezember, ohne Auszubildende (§ 267 Abs. 5 HGB)."
            error={error(String(year))}
          >
            {(control) => (
              <input
                {...control}
                className="num"
                inputMode="numeric"
                value={werte[year] ?? ""}
                onChange={(e) => setWerte((w) => ({ ...w, [year]: e.target.value }))}
              />
            )}
          </Field>
        ))}
      </div>
      <div className="actions">
        <button type="submit" className="btn" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

/** Ergebnis in einem Satz: Klasse, was offen ist und was zu tun ist */
function folge({ klasse, jahr, vorjahr, fragen, year }: GroessenklasseStand): string {
  const { mindestens, hoechstens } = klasse;
  if (hoechstens === "kleinst") return "Kleinstgesellschaft: Sie braucht keinen Anhang und hinterlegt nur die Bilanz.";
  const fehlt = fragen.some((y) => (y === year ? jahr : vorjahr)?.arbeitnehmer == null);
  if (mindestens === "kleinst")
    return fehlt
      ? `Ob sie eine Kleinstgesellschaft ohne Anhang oder eine ${GROESSENKLASSEN[hoechstens]} mit Anhang ist, entscheidet die Zahl der Arbeitnehmer. Trag sie unten ein.`
      : `Kleinstgesellschaft, wenn nicht noch die größere Klasse des Vorjahres gilt. Sonst ist sie eine ${GROESSENKLASSEN[hoechstens]} und braucht einen Anhang.`;
  const pruefung = mindestens === "klein" ? "" : " Der Abschluss muss geprüft werden (§ 316 HGB).";
  return `Mindestens eine ${GROESSENKLASSEN[mindestens]}: Der Abschluss braucht einen Anhang und wird binnen zwölf Monaten offengelegt (§ 325 HGB).${pruefung} Beides macht die Steuerberatung, OpenBuch erstellt keinen Anhang.`;
}
