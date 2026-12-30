import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { type getKontaktVorschlaege, kontaktVorschlagEntscheidenFn } from "../../server/functions/kontakt-vorschlaege.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Vom KI-Assistenten vorgeschlagene E-Mail oder Anschrift zum Übernehmen; `mitName` in der Liste, am Kontakt selbst steht er oben */
export function KontaktVorschlaege({
  vorschlaege,
  mitName = false,
  onUebernommen,
}: {
  vorschlaege: Awaited<ReturnType<typeof getKontaktVorschlaege>>;
  mitName?: boolean;
  onUebernommen?: () => void;
}) {
  const router = useRouter();
  const entscheiden = useServerFn(kontaktVorschlagEntscheidenFn);
  const { busy, notice, run } = useAction();
  const bearbeitet = useRecht("kontakte");
  if (vorschlaege.length === 0) return <NoticeBanner notice={notice} />;
  const klick = ({ id, geaendertAm }: (typeof vorschlaege)[number], uebernehmen: boolean) =>
    void run(
      async () => {
        await entscheiden({ data: { id, geaendertAm, uebernehmen } });
        // Mit sync steht der neue Kontakt schon da, wenn sein Formular neu aufgebaut wird; sonst zeigte es das Bisherige
        await router.invalidate({ sync: true });
        if (uebernehmen) onUebernommen?.();
      },
      uebernehmen ? "Übernommen." : "Vorschlag verworfen.",
    );
  return (
    <section className="card" aria-labelledby="kontakt-vorschlaege">
      <h2 id="kontakt-vorschlaege">Vom KI-Assistenten vorgeschlagen</h2>
      <p className="small muted" style={{ margin: 0 }}>
        Noch nicht geändert. An diese E-Mail und Anschrift gehen Rechnungen und Mahnungen: Übernimm nur, was du kennst.
      </p>
      {vorschlaege.map((vorschlag) => (
        <div className="history-row" key={vorschlag.id}>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
            {mitName && (
              <Link to="/kontakte/$id" params={{ id: vorschlag.contactId }} style={{ fontWeight: 500, overflowWrap: "anywhere" }}>
                {vorschlag.kontakt}
              </Link>
            )}
            {vorschlag.aenderungen.map(({ feld, name, bisher, neu }) => (
              <span key={feld} style={{ overflowWrap: "anywhere" }}>
                {name}: <strong>{neu || "leer"}</strong> <span className="small muted">statt {bisher || "leer"}</span>
              </span>
            ))}
            <span className="small muted" style={{ overflowWrap: "anywhere" }}>
              {formatDate(vorschlag.geaendertAm)} · von „{vorschlag.assistent}“
            </span>
          </div>
          {bearbeitet && (
            <div className="actions">
              <button type="button" className="btn" disabled={busy} aria-label={`Verwerfen: ${vorschlag.kontakt}`} onClick={() => klick(vorschlag, false)}>
                Verwerfen
              </button>
              <button type="button" className="btn" disabled={busy} aria-label={`Übernehmen: ${vorschlag.kontakt}`} onClick={() => klick(vorschlag, true)}>
                Übernehmen
              </button>
            </div>
          )}
        </div>
      ))}
      <NoticeBanner notice={notice} />
    </section>
  );
}
