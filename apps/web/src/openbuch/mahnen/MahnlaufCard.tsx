import type { Mahnplan } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getMahnplan, saveMahnplan } from "../../server/functions/openbuch-mahnlauf.ts";
import { useAutomatikFrage } from "./AutomatikFrage.tsx";
import type { FirmenMahnplan } from "./daten.ts";
import { ohneFehlerInAusgeschalteten, planAusTexten, planFehler, planTexte } from "./mahnplan-form.ts";
import { MahnplanFelder } from "./MahnplanFelder.tsx";

/** Mahnplan der Firma unter Einstellungen › Rechnungen. Lädt seinen Stand selbst, damit ihn nicht jeder andere Bereich mitlädt */
export function MahnlaufCard() {
  const laden = useServerFn(getMahnplan);
  const { notice, run } = useAction();
  const [stand, setStand] = useState<FirmenMahnplan | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen
  useEffect(() => void run(async () => setStand(await laden())), []);
  return (
    <section id="mahnlauf" className="card" aria-labelledby="mahnlauf-heading">
      <h2 id="mahnlauf-heading">Mahnlauf</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Welche Mahnstufe OpenBuch bei überfälligen Rechnungen vorbereitet und was sie kostet. Was wartet, gibst du im{" "}
        <Link to="/rechnungen/mahnwesen/freigeben">Mahnlauf</Link> frei. Leere Felder folgen den{" "}
        <Link to="/einstellungen" search={{ bereich: "firma" }} hash="company-dunning">
          Firmendaten
        </Link>
        . Am Kunden kannst du unter „Weitere Angaben“ einen eigenen Plan festlegen.
      </p>
      {stand ? (
        <PlanFormular stand={stand} />
      ) : notice ? (
        <NoticeBanner notice={notice} />
      ) : (
        <p className="muted" role="status" style={{ margin: 0 }}>
          Mahnplan wird geladen …
        </p>
      )}
    </section>
  );
}

function PlanFormular({ stand }: { stand: FirmenMahnplan }) {
  const speichern = useServerFn(saveMahnplan);
  const [texte, setTexte] = useState(() => planTexte(stand.plan));
  const { busy, notice, setNotice, run } = useAction();
  const { form, error, check } = useSubmitCheck(planFehler(texte));
  const sichern = async (plan: Mahnplan) => {
    await speichern({ data: plan });
    setNotice({ tone: "ok", text: "Mahnplan gespeichert." });
  };
  const frage = useAutomatikFrage(null, (plan) => void run(() => sichern(plan)));

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    const plan = planAusTexten(ohneFehlerInAusgeschalteten(texte));
    void run(async () => {
      if (!(await frage.fragen(plan))) await sichern(plan);
    });
  }

  return (
    <form ref={form} className="stack" onSubmit={onSubmit} aria-label="Mahnplan" noValidate>
      <MahnplanFelder texte={texte} onChange={setTexte} einstellungen={stand.einstellungen} error={error} />
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
      {frage.dialog}
    </form>
  );
}
