import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { holeAufgabenKarte } from "../../server/functions/kontaktpflege.ts";
import { AufgabeDialog } from "./AufgabeDialog.tsx";
import { AufgabenListe } from "./AufgabenListe.tsx";

export type AufgabenKartenStand = Awaited<ReturnType<typeof holeAufgabenKarte>>;

/** Karte der Übersicht: was dir gehört oder noch niemandem, die nächsten zuerst; abhaken und anlegen, ohne die Seite zu verlassen */
export function AufgabenKarte({ stand }: { stand: AufgabenKartenStand }) {
  const router = useRouter();
  const hole = useServerFn(holeAufgabenKarte);
  const { busy, notice, run } = useAction();
  /** Zuletzt Erledigtes, nur solange der Chip gewählt ist */
  const [erledigt, setErledigt] = useState<AufgabenKartenStand | null>(null);
  const [neu, setNeu] = useState(false);
  const { aufgaben, offen, heute } = erledigt ?? stand;
  const zeigeErledigte = () => run(async () => setErledigt(await hole({ data: { stand: "erledigt" } })));
  const neuLaden = async () => void (await Promise.all([router.invalidate({ sync: true }), erledigt && zeigeErledigte()]));
  const chip = (aktiv: boolean, label: string, onClick: () => void) => (
    <button type="button" className={aktiv ? "chip active" : "chip"} aria-pressed={aktiv} disabled={busy} onClick={onClick}>
      {label}
    </button>
  );
  return (
    <section className="card" aria-labelledby="aufgaben-heading">
      <div className="aufgaben-kopf">
        <h2 id="aufgaben-heading">Aufgaben</h2>
        <AddButton onClick={() => setNeu(true)}>Aufgabe</AddButton>
      </div>
      <div className="chip-row aufgaben-chips">
        {chip(erledigt === null, offen > 0 && !erledigt ? `Offen ${offen}` : "Offen", () => setErledigt(null))}
        {chip(erledigt !== null, "Erledigt", () => void zeigeErledigte())}
      </div>
      <NoticeBanner notice={notice} />
      {aufgaben.length === 0 && (
        <p className="small muted" style={{ margin: 0 }}>
          {erledigt ? "Noch nichts abgehakt." : "Nichts offen."}
        </p>
      )}
      <AufgabenListe aufgaben={aufgaben} heute={heute} onGeaendert={neuLaden} />
      <Link to="/aufgaben" search={erledigt ? { stand: "erledigt" } : {}} className="small">
        Alle Aufgaben
      </Link>
      {neu && <AufgabeDialog aufgabe={null} onClose={() => setNeu(false)} onGespeichert={neuLaden} />}
    </section>
  );
}
