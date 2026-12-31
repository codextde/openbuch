import { formatDecimal, fruehstueckImZimmerpreis, fruehstueckJeSatz, type Fruehstuecksteuer, fruehstuecksteuer, parseEuro } from "@haben/core";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { ohneSteuersatz } from "../../routes/_app/belege/-beleg-ohne-satz.ts";
import type { Detail } from "../../routes/_app/belege/-beleg-vorschau.tsx";
import type { DocumentFormState } from "../../routes/_app/belege/-beleg-zustand.ts";
import { fruehstueckHerausnehmen, zimmersatz } from "./fruehstueck.ts";

type Props = { f: DocumentFormState; data: Detail };

/** Hotelrechnung ohne herausgerechnetes Frühstück, nur wo der Inhaber selbst reist (belegkategorien) */
export function HotelFruehstueck({ f, data }: Props) {
  const [offen, setOffen] = useState(false);
  const hotel = f.positionen.some((p) => p.category === "uebernachtung" && (p.net ?? 0) > 0);
  const fertig = f.positionen.some((p) => p.category === "eigeneVerpflegung");
  if (!hotel || fertig || !data.categories.some((k) => k.value === "eigeneVerpflegung")) return null;
  const vorsteuer = !f.vorsteuerBeleg.company.kleinunternehmer && !data.ohneVorsteuerabzug;
  return (
    <section className="banner banner-info anzahlung-abziehen" aria-label="Frühstück im Hotel">
      <p>
        War Frühstück dabei? Dein eigenes ist keine Ausgabe, dafür gibt es die Verpflegungspauschale.
        {vorsteuer && " Die Vorsteuer darauf bekommst du trotzdem."}
      </p>
      <button type="button" className="btn btn-sm" style={{ marginTop: 8 }} onClick={() => setOffen(true)}>
        Frühstück herausrechnen
      </button>
      {offen && <FruehstueckDialog f={f} data={data} onClose={() => setOffen(false)} />}
    </section>
  );
}

const ART = [
  { value: "eigen", label: "Mit eigenem Betrag" },
  { value: "enthalten", label: "Im Zimmerpreis oder in einer Pauschale" },
] as const;

const STEUER: Record<string, string> = { geteilt: "Speisen 7 %, Getränke 19 % (70 zu 30)", 1900: "Ganz zu 19 %", 700: "Ganz zu 7 %" };

function FruehstueckDialog({ f, data, onClose }: Props & { onClose: () => void }) {
  const datum = f.serviceFrom || f.documentDate || "";
  const inland = !f.foreign && zimmersatz(f.positionen) !== 0;
  // Ohne Satz im Formular (Kleinunternehmer) kommt der ganze Betrag aus dem Zimmer
  const mitSteuer = inland && !ohneSteuersatz(f, data);
  const [art, setArt] = useState<(typeof ART)[number]["value"]>("eigen");
  const [betrag, setBetrag] = useState("");
  const [steuer, setSteuer] = useState<Fruehstuecksteuer>(() => fruehstuecksteuer(datum));
  const [anzahl, setAnzahl] = useState("1");
  const [je, setJe] = useState(() => (inland && datum ? formatDecimal(fruehstueckImZimmerpreis(datum)) : ""));
  const eigen = art === "eigen";
  const brutto = eigen ? parseEuro(betrag) : (parseEuro(je) ?? 0) * Number(anzahl);
  const neu = brutto
    ? fruehstueckHerausnehmen(f.positionen, eigen && mitSteuer ? fruehstueckJeSatz(brutto, steuer) : [{ taxRate: zimmersatz(f.positionen), brutto }], f.basis)
    : null;
  const falsch = !brutto || brutto < 0 ? "Schreib den Betrag wie 12,00." : typeof neu === "string" ? neu : null;
  const { form, error, check } = useSubmitCheck({
    betrag: eigen ? falsch : null,
    je: eigen ? null : falsch,
    anzahl: eigen || Number(anzahl) > 0 ? null : "Mindestens 1.",
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!check() || !neu || typeof neu === "string") return;
    f.setPositionen(neu);
    f.setDirty(true);
    onClose();
  };
  return (
    <FormDialog open title="Frühstück herausrechnen" onClose={onClose}>
      <form ref={form} className="stack" onSubmit={onSubmit} noValidate>
        <Optionsfelder label="So steht es auf der Rechnung" options={ART} value={art} onChange={setArt} />
        {eigen ? (
          <div className="form-row cols-2">
            <Field label="Frühstück zusammen, brutto" error={error("betrag")}>
              {(control) => (
                <input {...control} className="num" inputMode="decimal" autoComplete="off" value={betrag} onChange={(e) => setBetrag(e.target.value)} />
              )}
            </Field>
            {mitSteuer && (
              <Field label="Umsatzsteuer darauf">
                {(control) => (
                  <select
                    {...control}
                    value={String(steuer)}
                    onChange={(e) => setSteuer(e.target.value === "geteilt" ? "geteilt" : (Number(e.target.value) as 700 | 1900))}
                  >
                    {["geteilt", "700", "1900"].map((s) => (
                      <option key={s} value={s}>
                        {STEUER[s]}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </div>
        ) : (
          <div className="form-row cols-2">
            <Field label="Zahl der Frühstücke" error={error("anzahl")}>
              {(control) => (
                <input
                  {...control}
                  className="num"
                  inputMode="numeric"
                  autoComplete="off"
                  value={anzahl}
                  onChange={(e) => setAnzahl(e.target.value.replace(/\D/g, ""))}
                />
              )}
            </Field>
            <Field
              label="Je Frühstück, brutto"
              error={error("je")}
              hint="20 % der vollen Verpflegungspauschale: im Inland 5,60 €, im Ausland der Satz des Landes"
            >
              {(control) => <input {...control} className="num" inputMode="decimal" autoComplete="off" value={je} onChange={(e) => setJe(e.target.value)} />}
            </Field>
          </div>
        )}
        <p className="small muted" style={{ margin: 0 }}>
          OpenBuch teilt die Positionen auf. {mitSteuer ? "Summe und Umsatzsteuer der Rechnung bleiben gleich." : "Die Summe der Rechnung bleibt gleich."}
        </p>
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary">
            Herausrechnen
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
