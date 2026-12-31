import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useAction } from "../../lib/use-action.ts";
import type { getLohn } from "../../server/functions/lohn.ts";
import { zuschussUebernehmenFn } from "../../server/functions/lohn-erstattung.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

type Offen = Awaited<ReturnType<typeof getLohn>>["zuschuesse"][number];

/** Mutterschutz: der Zuschuss zum Mutterschaftsgeld, solange er nicht oder anders in den Bezügen steht */
export function ZuschussHinweis({ offen, name, jahr, monat, ruht }: { offen: Offen | undefined; name: string; jahr: number; monat: number; ruht: boolean }) {
  const router = useRouter();
  const uebernehmen = useServerFn(zuschussUebernehmenFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      {offen && (
        <div className="banner banner-info stack" role="note" style={{ gap: 8 }}>
          <span>
            <Link to="/lohn/abwesenheiten/$id" params={{ id: offen.employeeId }}>
              Mutterschutz
            </Link>
            :{" "}
            {offen.jeTag === null || offen.betrag === null
              ? "Für den Zuschuss zum Mutterschaftsgeld fehlen die Abrechnungen der letzten drei Monate. Trag das Netto je Kalendertag dort ein."
              : `Du zahlst ${offen.tage} Tage lang ${formatEuro(offen.jeTag)} Zuschuss zum Mutterschaftsgeld, zusammen ${formatEuro(offen.betrag)}${offen.eingetragen > 0 ? ` statt ${formatEuro(offen.eingetragen)}` : ""}. Die Krankenkasse erstattet ihn ganz.`}
            {ruht && " Nimm dafür den Vermerk heraus, dass die Beschäftigung in diesem Monat ruht."}
          </span>
          {offen.betrag !== null && !ruht && (
            <div className="actions">
              <button
                type="button"
                className="btn btn-sm"
                disabled={busy}
                onClick={() =>
                  void run(async () => {
                    await uebernehmen({ data: { employeeId: offen.employeeId, jahr, monat } });
                    await router.invalidate({ sync: true });
                  }, "Zuschuss eingetragen.")
                }
              >
                Zuschuss übernehmen<span className="visually-hidden">: {name}</span>
              </button>
            </div>
          )}
        </div>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}
