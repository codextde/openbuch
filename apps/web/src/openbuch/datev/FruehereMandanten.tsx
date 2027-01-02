import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { useAction } from "../../lib/use-action.ts";
import { decideDatev } from "../../server/functions/datev-verbindung.ts";
import type { DatevUngeklaert } from "../../server/modules/kanzleiversand/index.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { LAUFSTAND, nummern, UMGEBUNG } from "./begriffe.ts";
import { Entscheiden } from "./Entscheiden.tsx";

/** Ungeklärtes bei einem Mandanten, mit dem OpenBuch nicht mehr verbunden ist; die Monatsliste zeigt nur den verbundenen */
export function FruehereMandanten({ laeufe }: { laeufe: readonly DatevUngeklaert[] }) {
  const router = useRouter();
  const entscheiden = useServerFn(decideDatev);
  const darfSenden = useRecht("exporte");
  const { busy, notice, run } = useAction();
  if (laeufe.length === 0) return null;
  return (
    <section className="card stack" aria-labelledby="datev-frueher-heading">
      <h2 id="datev-frueher-heading">Ungeklärt bei einem früheren Mandanten</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Diese Stapel gingen an Nummern, mit denen OpenBuch nicht mehr verbunden ist. Frag die Kanzlei von damals, was sie davon hat.
      </p>
      <NoticeBanner notice={notice} />
      <table className="report-table stack-table" aria-label="Ungeklärte Übertragungen">
        <thead>
          <tr>
            <th scope="col">Monat</th>
            <th scope="col">Mandant</th>
            <th scope="col">Stand</th>
          </tr>
        </thead>
        <tbody>
          {laeufe.map((lauf) => {
            const { id, titel, mandant, umgebung, status, meldung } = lauf;
            const { text, ...look } = LAUFSTAND[status];
            return (
              <tr key={id}>
                <th scope="row" data-label="Monat">
                  {titel}
                </th>
                <td data-label="Mandant">
                  {nummern(mandant)}
                  {umgebung === "sandbox" ? `, ${UMGEBUNG.sandbox}` : ""}
                </td>
                <td data-label="Stand">
                  <Status {...look} inline>
                    {text}
                  </Status>
                  {meldung && (
                    <span className="small" style={{ display: "block" }}>
                      {meldung}
                    </span>
                  )}
                  {darfSenden && (status === "ungewiss" || status === "doppelt") && (
                    <Entscheiden
                      lauf={lauf}
                      titel={titel}
                      busy={busy}
                      onFragen={null}
                      onEntscheiden={(was) =>
                        void run(async () => {
                          await entscheiden({ data: { id, was } });
                          await router.invalidate();
                        })
                      }
                    />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
