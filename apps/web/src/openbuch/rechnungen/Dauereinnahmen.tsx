import { formatEuro, recurrenceLabel } from "@haben/core";
import { Link, useNavigate, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { type ActionMenuItem, MoreActionsMenu } from "../../components/MoreActionsMenu.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { RecurringDocumentStatus } from "../../components/RecurringStatus.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getDauerbelegList } from "../../server/functions/dauerbelege.ts";
import { changeDauereinnahme } from "../../server/functions/openbuch-dauerbelege.ts";
import { useState } from "react";
import { useRecht } from "../rechte/use-recht.tsx";

type Einnahme = Awaited<ReturnType<typeof getDauerbelegList>>["einnahmen"][number];
type Aktion = "pausieren" | "fortsetzen" | "beenden" | "loeschen";

const ERLEDIGT = { pausieren: "Pausiert.", fortsetzen: "Fortgesetzt.", beenden: "Beendet.", loeschen: "Gelöscht." } as const;
const FRAGE = {
  beenden: { titel: "beenden", text: "Es entstehen keine Einnahmen mehr. Die gebuchten bleiben." },
  loeschen: { titel: "löschen", text: "Die Vorlage wird endgültig entfernt." },
} as const;

/** Wiederkehrende Einnahmen ohne eigene Rechnung unter den Dauerbelegen; ohne eine steht nichts da */
export function Dauereinnahmen({ einnahmen }: { einnahmen: Einnahme[] }) {
  const router = useRouter();
  const navigate = useNavigate();
  const aendern = useServerFn(changeDauereinnahme);
  const { busy, notice, run } = useAction();
  const abschliessen = useRecht("festschreiben");
  const [frage, setFrage] = useState<{ einnahme: Einnahme; aktion: "beenden" | "loeschen" } | null>(null);
  if (einnahmen.length === 0) return null;

  const ausfuehren = (id: string, aktion: Aktion) =>
    void run(async () => {
      await aendern({ data: { id, aktion } });
      await router.invalidate({ sync: true });
    }, ERLEDIGT[aktion]);
  const menue = (e: Einnahme): ActionMenuItem[] => [
    ...(e.status === "beendet"
      ? []
      : [{ key: "aendern", label: "Ändern", onSelect: () => void navigate({ to: "/rechnungen/einnahme", search: { dauer: e.id } }) }]),
    e.status === "aktiv"
      ? { key: "pausieren", label: "Pausieren", disabled: busy, onSelect: () => ausfuehren(e.id, "pausieren") }
      : { key: "fortsetzen", label: "Fortsetzen", disabled: busy, onSelect: () => ausfuehren(e.id, "fortsetzen") },
    ...(e.status === "beendet" ? [] : [{ key: "beenden", label: "Beenden", disabled: busy, onSelect: () => setFrage({ einnahme: e, aktion: "beenden" }) }]),
    ...(e.anzahl === 0
      ? [{ key: "loeschen", label: "Löschen", danger: true, trenner: true, disabled: busy, onSelect: () => setFrage({ einnahme: e, aktion: "loeschen" }) }]
      : []),
  ];

  return (
    <section className="card stack" aria-labelledby="dauereinnahmen-heading">
      <h2 id="dauereinnahmen-heading">Wiederkehrende Einnahmen</h2>
      <NoticeBanner notice={notice} />
      <ul className="dauereinnahmen">
        {einnahmen.map((e) => (
          <li key={e.id}>
            <span>
              <span>
                {e.angaben.wofuer} <RecurringDocumentStatus status={e.status} lastError={e.lastError} />
              </span>
              <span className="small muted">
                {e.kunde ?? "Diverse Kunden"} · {recurrenceLabel(e.recurrence)}
                {e.status === "aktiv" && `, nächste am ${formatDate(e.nextDate)}`} ·{" "}
                {e.anzahl === 0 ? "noch keine gebucht" : <Link to="/rechnungen">{`${e.anzahl} gebucht`}</Link>}
              </span>
              {e.lastError && <span className="small">{e.lastError}</span>}
            </span>
            <span className="num">{formatEuro(e.angaben.betraege.reduce((s, b) => s + b.brutto, 0))}</span>
            {abschliessen && <MoreActionsMenu ghost schwebend label={`Aktionen für ${e.angaben.wofuer}`} items={menue(e)} />}
          </li>
        ))}
      </ul>
      <ConfirmDialog
        open={frage !== null}
        title={frage ? `${frage.einnahme.angaben.wofuer} ${FRAGE[frage.aktion].titel}?` : ""}
        confirmLabel={frage?.aktion === "loeschen" ? "Löschen" : "Beenden"}
        danger={frage?.aktion === "loeschen"}
        onConfirm={() => frage && ausfuehren(frage.einnahme.id, frage.aktion)}
        onClose={() => setFrage(null)}
      >
        <p>{frage && FRAGE[frage.aktion].text}</p>
      </ConfirmDialog>
    </section>
  );
}
