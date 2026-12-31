import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { decideWebshopOrder } from "../../server/functions/webshops.ts";
import type { KlaerVorgang, ShopVorgang } from "./texte.ts";

type Aktion = Parameters<typeof decideWebshopOrder>[0]["data"]["aktion"];

const titel = (v: ShopVorgang): string => `${v.art === "erstattung" ? "Erstattung zu" : "Bestellung"} ${v.nummer}`;
const betrag = (v: ShopVorgang): string =>
  v.waehrung === "EUR" ? formatEuro(v.brutto) : `${(v.brutto / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 })} ${v.waehrung}`;

function aktionen(v: KlaerVorgang): { aktion: Aktion; label: string }[] {
  if (v.status === "gebucht") return [{ aktion: "erledigt", label: "Erledigt" }];
  const weiter: { aktion: Aktion; label: string }[] =
    v.wahl === "gemeldet"
      ? [{ aktion: "gemeldet", label: "Trotzdem übernehmen" }]
      : v.wahl === "aufteilung"
        ? [
            { aktion: "satz_7", label: "Alles zu 7 %" },
            { aktion: "satz_19", label: "Alles zu 19 %" },
            { aktion: "anteilig", label: "Anteilig" },
          ]
        : v.wahl === "anteilig"
          ? [{ aktion: "anteilig", label: "Anteilig" }]
          : [{ aktion: "erneut", label: v.wahl === "zusaetzlich" ? "Zusätzlich übernehmen" : "Noch einmal versuchen" }];
  return [{ aktion: "uebergehen", label: "Nicht übernehmen" }, ...weiter];
}

function Beleg({ vorgang: v }: { vorgang: ShopVorgang }) {
  if (!v.invoiceId) return <>Direkt mit der Zahlung</>;
  return (
    <Link to="/rechnungen/$id" params={{ id: v.invoiceId }}>
      {v.belegNummer ?? "Entwurf öffnen"}
    </Link>
  );
}

function Zeile({ vorgang: v }: { vorgang: KlaerVorgang }) {
  const router = useRouter();
  const entscheiden = useServerFn(decideWebshopOrder);
  const { busy, notice, run } = useAction();
  return (
    <article className="rueckfrage" aria-label={titel(v)}>
      <div className="rueckfrage-kopf">
        <strong>{titel(v)}</strong>
        <span className="num">{betrag(v)}</span>
      </div>
      <p style={{ margin: 0, maxWidth: "72ch" }}>{v.grund}</p>
      <span className="small muted">
        {[v.shop, formatDate(v.tag), v.land].filter(Boolean).join(" · ")}
        {v.invoiceId && (
          <>
            {" · "}
            <Beleg vorgang={v} />
          </>
        )}
      </span>
      <NoticeBanner notice={notice} />
      <div className="actions">
        {aktionen(v).map(({ aktion, label }) => (
          <button
            key={aktion}
            type="button"
            className="btn btn-sm"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                await entscheiden({ data: { id: v.id, aktion } });
                await router.invalidate();
              })
            }
          >
            {label}
          </button>
        ))}
      </div>
    </article>
  );
}

/** Was OpenBuch nicht allein übernimmt, mit dem Grund und den Wegen weiter */
export function ZuKlaeren({ vorgaenge }: { vorgaenge: KlaerVorgang[] }) {
  if (vorgaenge.length === 0) return null;
  return (
    <section className="card" aria-labelledby="shop-klaeren">
      <h2 id="shop-klaeren">Zu klären</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Was hier steht, ist noch nicht gebucht oder hat sich im Shop danach geändert. Deine Entscheidung übernimmt der nächste Abgleich.
      </p>
      {vorgaenge.map((v) => (
        <Zeile key={v.id} vorgang={v} />
      ))}
    </section>
  );
}

export function ZuletztUebernommen({ vorgaenge }: { vorgaenge: ShopVorgang[] }) {
  if (vorgaenge.length === 0) return null;
  return (
    <section className="card" aria-labelledby="shop-letzte">
      <h2 id="shop-letzte">Zuletzt übernommen</h2>
      <ScrollTable className="report-table stack-table">
        <thead>
          <tr>
            <th>Vorgang</th>
            <th>Tag</th>
            <th>Beleg</th>
            <th>Zahlung</th>
            <th className="num">Betrag</th>
          </tr>
        </thead>
        <tbody>
          {vorgaenge.map((v) => (
            <tr key={v.id}>
              <td>{titel(v)}</td>
              <td data-label="Tag">{formatDate(v.tag)}</td>
              <td data-label="Beleg">
                <Beleg vorgang={v} />
              </td>
              <td data-label="Zahlung">
                <Status tone={v.bezahlt ? "ok" : v.zahlungFehler ? "warn" : "neutral"} {...(v.zahlungFehler ? { hinweis: v.zahlungFehler } : {})}>
                  {v.bezahlt ? "Zugeordnet" : v.zahlungFehler ? "Von Hand" : "Offen"}
                </Status>
              </td>
              <td className="num" data-label="Betrag">
                {betrag(v)}
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </section>
  );
}
