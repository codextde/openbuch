import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getAnmeldungen, setIpSpeichernFn } from "../../server/functions/protokoll.ts";
import { ANMELDEART } from "../zugang/anmeldeart.ts";

type Data = Awaited<ReturnType<typeof getAnmeldungen>>;

/** Wer sich wann womit angemeldet hat; die IP-Adresse nur, wenn ein Inhaber sie einschaltet */
export function AnmeldungenListe({ anmeldungen, ipSpeichern }: Pick<Data, "anmeldungen" | "ipSpeichern">) {
  const router = useRouter();
  const setze = useServerFn(setIpSpeichernFn);
  const { busy, notice, run } = useAction();
  const mitIp = ipSpeichern || anmeldungen.some(({ ip }) => ip);
  return (
    <>
      <section className="card" aria-label="Anmeldungen">
        {anmeldungen.length === 0 ? (
          <p className="muted" style={{ margin: 0 }}>
            Keine Anmeldung in diesem Zeitraum.
          </p>
        ) : (
          <table className="report-table stack-table protokoll-tabelle">
            <thead>
              <tr>
                <th scope="col">Zeitpunkt</th>
                <th scope="col">Person</th>
                <th scope="col">Anmeldung mit</th>
                <th scope="col">Gerät</th>
                {mitIp && <th scope="col">IP-Adresse</th>}
              </tr>
            </thead>
            <tbody>
              {anmeldungen.map((a) => (
                <tr key={a.id}>
                  <td data-label="Zeitpunkt" className="small muted">
                    {formatDateTime(a.am)}
                  </td>
                  <td data-label="Person">{a.person}</td>
                  <td data-label="Anmeldung mit">{ANMELDEART[a.art] ?? a.art}</td>
                  <td data-label="Gerät">{a.geraet || "–"}</td>
                  {mitIp && (
                    <td data-label="IP-Adresse" className="mono small">
                      {a.ip ?? "–"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
      <section className="card" aria-label="IP-Adressen">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={ipSpeichern}
            disabled={busy}
            onChange={(event) => {
              const an = event.target.checked;
              void run(async () => {
                await setze({ data: an });
                await router.invalidate();
              });
            }}
          />
          <span>
            IP-Adresse jeder Anmeldung speichern
            <span className="small muted" style={{ display: "block" }}>
              OpenBuch löscht sie nach 90 Tagen, beim Ausschalten sofort. Sag den Leuten mit Zugang vorher Bescheid.
            </span>
          </span>
        </label>
        <NoticeBanner notice={notice} />
      </section>
    </>
  );
}
