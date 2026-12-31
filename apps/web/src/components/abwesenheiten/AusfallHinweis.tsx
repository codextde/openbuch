import { formatHundredths, LOHNARTEN } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAction } from "../../lib/use-action.ts";
import type { getLohn } from "../../server/functions/lohn.ts";
import { ausfallUebernehmenFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Offen = Awaited<ReturnType<typeof getLohn>>["ausfall"][number]["offen"];

/** Stundenlohn: Stunden, die ohne Arbeit bezahlt werden und noch nicht oder anders in den Bezügen stehen */
export function AusfallHinweis({ employeeId, name, jahr, monat, offen }: { employeeId: string; name: string; jahr: number; monat: number; offen: Offen }) {
  const router = useRouter();
  const uebernehmen = useServerFn(ausfallUebernehmenFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      {offen.length > 0 && (
        <div className="banner banner-info stack" role="note" style={{ gap: 8 }}>
          <span>
            Auch ohne Arbeit bezahlt, laut Arbeitszeit, Feiertagen und{" "}
            <Link to="/lohn/abwesenheiten/$id" params={{ id: employeeId }}>
              Abwesenheiten
            </Link>
            :{" "}
            {offen
              .map(
                (a) => `${LOHNARTEN[a.lohnart].name} ${formatHundredths(a.stunden)} Stunden${a.eingetragen ? ` statt ${formatHundredths(a.eingetragen)}` : ""}`,
              )
              .join(", ")}
            .
            {offen.some((a) => a.kurzarbeit) &&
              " Bei Kurzarbeit nur für den Anteil der Stunden, der an den kranken Tagen nicht ausfällt. Kennst du ihn genau, trag ihn selbst ein."}
          </span>
          <div className="actions">
            <button
              type="button"
              className="btn btn-sm"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  await uebernehmen({ data: { employeeId, jahr, monat } });
                  await router.invalidate({ sync: true });
                }, "Stunden eingetragen.")
              }
            >
              Stunden übernehmen<span className="visually-hidden">: {name}</span>
            </button>
          </div>
        </div>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}
