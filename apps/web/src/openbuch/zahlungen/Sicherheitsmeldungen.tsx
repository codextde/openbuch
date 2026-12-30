import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { type getSicherheitsmeldungen, liesSicherheitsmeldungFn } from "../../server/functions/sicherheitsmeldungen.ts";

/** Änderungen am Bankzugang und an der Freigabe von Zahlungen; jeder Inhaber sieht sie, bis er sie gelesen hat */
export function Sicherheitsmeldungen({ meldungen, nichtZugestellt }: Awaited<ReturnType<typeof getSicherheitsmeldungen>>) {
  const router = useRouter();
  const lesen = useServerFn(liesSicherheitsmeldungFn);
  const { busy, notice, run } = useAction();
  return (
    <>
      {meldungen.map((m) => (
        <section key={m.id} className="banner banner-warn" aria-label={m.titel} style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
          <span style={{ flex: "1 1 280px", overflowWrap: "anywhere" }}>
            <strong>{m.titel}.</strong> {m.text} Geändert von {m.von ?? "einem gelöschten Zugang"} am {formatDateTime(m.createdAt)}. Kennst du den Grund nicht,
            prüfe Bankzugang, Einstellungen und Zugänge.
          </span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={busy}
            aria-label={`${m.titel}: gelesen`}
            onClick={() =>
              void run(async () => {
                await lesen({ data: { id: m.id } });
                await router.invalidate();
              })
            }
          >
            Gelesen
          </button>
        </section>
      ))}
      {nichtZugestellt.length > 0 && <NichtZugestellt hinweise={nichtZugestellt} />}
      <NoticeBanner notice={notice} />
    </>
  );
}

/** Ohne funktionierenden E-Mail-Zugang erreicht ein Sicherheitshinweis die Person sonst nicht */
function NichtZugestellt({ hinweise }: { hinweise: Awaited<ReturnType<typeof getSicherheitsmeldungen>>["nichtZugestellt"] }) {
  return (
    <section className="banner banner-warn" aria-label="Sicherheitshinweise ohne E-Mail">
      <div style={{ minWidth: 0, overflowWrap: "anywhere" }}>
        <strong>
          {hinweise.length === 1 ? "Ein Sicherheitshinweis ließ" : `${hinweise.length} Sicherheitshinweise ließen`} sich nicht per E-Mail zustellen.
        </strong>
        <ul style={{ margin: "4px 0", paddingLeft: 20 }}>
          {hinweise.map((h) => (
            <li key={h.id}>
              {h.betreff}: {h.satz}
            </li>
          ))}
        </ul>
        Kennst du den Grund nicht, prüfe Zugänge und{" "}
        <Link to="/einstellungen" search={{ bereich: "email" }}>
          E-Mail-Versand
        </Link>
        .
      </div>
    </section>
  );
}
