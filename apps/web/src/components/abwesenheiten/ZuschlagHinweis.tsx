import { formatEuro, LOHNARTEN } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAction } from "../../lib/use-action.ts";
import type { getLohn } from "../../server/functions/lohn.ts";
import { zuschlaegeUebernehmenFn } from "../../server/functions/lohn-abwesenheiten.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Offen = Awaited<ReturnType<typeof getLohn>>["zuschlaege"][number]["offen"];

/** Zuschläge für Nacht, Sonntag und Feiertag, die auch ohne Arbeit weiterzuzahlen sind, mit der Rechnung */
export function ZuschlagHinweis({ employeeId, name, jahr, monat, offen }: { employeeId: string; name: string; jahr: number; monat: number; offen: Offen }) {
  const router = useRouter();
  const uebernehmen = useServerFn(zuschlaegeUebernehmenFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      {offen.length > 0 && (
        <div className="banner banner-info stack" role="note" style={{ gap: 8 }}>
          <span>Zuschläge laufen im Urlaub, bei Krankheit und an freien Feiertagen mit dem Durchschnitt der letzten drei Monate weiter:</span>
          <ul style={{ margin: 0, paddingLeft: 20 }}>
            {offen.map((z) => (
              <li key={z.lohnart}>
                {z.betrag !== null && (
                  <>
                    {LOHNARTEN[z.lohnart].name} <span className="amount">{formatEuro(z.betrag)}</span>
                    {z.eingetragen > 0 && <> statt {formatEuro(z.eingetragen)}</>}.{" "}
                  </>
                )}
                <span className="small">{z.rechnung.join(" ")}</span>
              </li>
            ))}
          </ul>
          {offen.some((z) => z.betrag !== null) && (
            <div className="actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await uebernehmen({ data: { employeeId, jahr, monat } });
                    await router.invalidate({ sync: true });
                  }, "Zuschläge eingetragen.")
                }
              >
                Zuschläge übernehmen<span className="visually-hidden">: {name}</span>
              </button>
            </div>
          )}
        </div>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}
