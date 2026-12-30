import { MAHNPLAN_AUS, type Mahnplan } from "@haben/core";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getKundenMahnplan, saveKundenMahnplan } from "../../server/functions/openbuch-mahnlauf.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { useAutomatikFrage } from "./AutomatikFrage.tsx";
import type { KundenMahnplan } from "./daten.ts";
import { ohneFehlerInAusgeschalteten, planAusTexten, planFehler, planKurz, planTexte } from "./mahnplan-form.ts";
import { MahnplanFelder } from "./MahnplanFelder.tsx";

type Wahl = "firma" | "eigen" | "aus";
const WAHL: Record<Wahl, string> = {
  firma: "wie in den Einstellungen",
  eigen: "eigener Plan für diesen Kunden",
  aus: "nicht im Mahnlauf",
};

const istAus = (plan: Mahnplan) => Object.values(plan.stufen).every((s) => s.modus === "aus");
const wahlVon = (plan: Mahnplan | null): Wahl => (plan === null ? "firma" : istAus(plan) ? "aus" : "eigen");

/** Mahnplan am Kunden: eine Zeile mit dem Stand, geändert wird er in einem Dialog, der für sich speichert */
export function KontaktMahnplan({ contactId, plan: gespeichert }: { contactId: string; plan: Mahnplan | null }) {
  const laden = useServerFn(getKundenMahnplan);
  const { busy, notice, run } = useAction();
  const [plan, setPlan] = useState(gespeichert);
  const [offen, setOffen] = useState<KundenMahnplan | null>(null);
  const wahl = wahlVon(plan);
  const bedienbar = useRecht("festschreiben");
  return (
    <div style={{ gridColumn: "1 / -1" }}>
      <p className="small" style={{ margin: 0 }}>
        Mahnlauf: {plan && wahl === "eigen" ? planKurz(plan) : WAHL[wahl]}{" "}
        {bedienbar && (
          <button type="button" className="link-button" disabled={busy} onClick={() => void run(async () => setOffen(await laden({ data: contactId })))}>
            Mahnplan ändern
          </button>
        )}
      </p>
      {plan && (
        <p className="field-hint" style={{ margin: 0 }}>
          Der Schalter darüber gilt nicht, solange der Kunde einen eigenen Plan hat.
        </p>
      )}
      <NoticeBanner notice={notice} />
      {offen && (
        <PlanDialog
          contactId={contactId}
          stand={offen}
          onClose={() => setOffen(null)}
          onSaved={(neu) => {
            setPlan(neu);
            setOffen(null);
          }}
        />
      )}
    </div>
  );
}

function PlanDialog({
  contactId,
  stand,
  onClose,
  onSaved,
}: {
  contactId: string;
  stand: KundenMahnplan;
  onClose: () => void;
  onSaved: (plan: Mahnplan | null) => void;
}) {
  const speichern = useServerFn(saveKundenMahnplan);
  const [wahl, setWahl] = useState(() => wahlVon(stand.kunde));
  // Ein neuer eigener Plan beginnt mit dem der Firma
  const [texte, setTexte] = useState(() => planTexte(stand.kunde && !istAus(stand.kunde) ? stand.kunde : stand.plan));
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck(wahl === "eigen" ? planFehler(texte) : {});

  const sichern = async (plan: Mahnplan | null) => {
    await speichern({ data: { id: contactId, plan } });
    onSaved(plan);
  };
  const frage = useAutomatikFrage(contactId, (plan) => void run(() => sichern(plan)));

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    // Das Kontaktformular steht um den Dialog, und React reicht das Ereignis durch das Portal weiter
    event.stopPropagation();
    if (!check()) return;
    const plan = { firma: null, aus: MAHNPLAN_AUS, eigen: planAusTexten(ohneFehlerInAusgeschalteten(texte)) }[wahl];
    void run(async () => {
      if (!plan || !(await frage.fragen(plan))) await sichern(plan);
    });
  }

  return (
    <FormDialog open title="Mahnplan des Kunden" onClose={onClose} gesperrt={busy}>
      <form ref={form} onSubmit={onSubmit} aria-label="Mahnplan des Kunden" noValidate>
        <Field label="Für diesen Kunden gilt">
          {(control) => (
            <select {...control} value={wahl} onChange={(e) => setWahl(e.target.value as Wahl)}>
              {(["firma", "eigen", "aus"] as const).map((w) => (
                <option key={w} value={w}>
                  {WAHL[w]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {wahl === "firma" && (
          <p className="small muted" style={{ margin: 0 }}>
            {stand.plan ? planKurz(stand.plan) : "Zurzeit ist dort keine Stufe eingeschaltet."}
          </p>
        )}
        {wahl === "eigen" && <MahnplanFelder texte={texte} onChange={setTexte} einstellungen={stand.einstellungen} firma={stand.plan} error={error} />}
        {wahl === "aus" && (
          <p className="small muted" style={{ margin: 0 }}>
            OpenBuch bereitet für diesen Kunden nichts vor. Von Hand mahnen kannst du ihn weiterhin.
          </p>
        )}
        <NoticeBanner notice={notice} />
        <div className="actions">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Speichern
          </button>
        </div>
        {frage.dialog}
      </form>
    </FormDialog>
  );
}
