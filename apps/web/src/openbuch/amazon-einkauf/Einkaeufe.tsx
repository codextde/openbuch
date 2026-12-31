import { formatEuro } from "@haben/core";
import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Status, type StatusLook } from "../../components/Status.tsx";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { retryAmazonEinkauf } from "../../server/functions/amazon-einkauf.ts";
import type { EinkaufDaten } from "./ZugangFormular.tsx";

type Einkauf = EinkaufDaten["letzte"][number];

const LOOK: Record<Einkauf["status"], StatusLook> = {
  offen: { tone: "neutral", text: "Wartet auf Amazon" },
  angefordert: { tone: "info", text: "Wird geholt", pulse: true },
  uebernommen: { tone: "ok", text: "Geholt" },
  vorhanden: { tone: "neutral", text: "War schon da" },
  fehlt: { tone: "warn", text: "Ohne Rechnung" },
};

const betrag = ({ brutto, waehrung, art }: Einkauf): string => {
  const wert = art === "gutschrift" ? -brutto : brutto;
  return waehrung === "EUR" ? formatEuro(wert) : `${(wert / 100).toLocaleString("de-DE", { minimumFractionDigits: 2 })} ${waehrung}`;
};

function Angaben({ einkauf: e }: { einkauf: Einkauf }) {
  return (
    <>
      <td data-label="Bestellung" style={{ overflowWrap: "anywhere" }}>
        {e.bestellung}
      </td>
      <td data-label="Tag">{formatDate(e.tag)}</td>
      <td data-label="Verkäufer" style={{ overflowWrap: "anywhere" }}>
        {e.verkaeufer}
      </td>
    </>
  );
}

/** Lieferungen, zu denen Amazon keine Rechnung hat: Die braucht es für den Vorsteuerabzug vom Händler */
export function OhneRechnung({ einkaeufe }: { einkaeufe: Einkauf[] }) {
  const router = useRouter();
  const nochmal = useServerFn(retryAmazonEinkauf);
  const { busy, notice, run } = useAction();
  if (einkaeufe.length === 0) return null;
  return (
    <section className="card" aria-labelledby="einkauf-ohne">
      <h2 id="einkauf-ohne">Ohne Rechnung</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: "72ch" }}>
        Amazon hat dazu keine Rechnung. Frag beim Verkäufer nach, ohne sie gibt es keine Vorsteuer (§ 15 Abs. 1 Nr. 1 UStG).
      </p>
      <NoticeBanner notice={notice} />
      <ScrollTable className="report-table stack-table">
        <thead>
          <tr>
            <th>Bestellung</th>
            <th>Tag</th>
            <th>Verkäufer</th>
            <th className="num">Betrag</th>
            <th aria-label="Aktion" />
          </tr>
        </thead>
        <tbody>
          {einkaeufe.map((e) => (
            <tr key={e.id}>
              <Angaben einkauf={e} />
              <td className="num" data-label="Betrag">
                {betrag(e)}
              </td>
              <td>
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={busy}
                  aria-label={`Rechnung zu ${e.bestellung} noch einmal anfordern`}
                  onClick={() =>
                    void run(async () => {
                      await nochmal({ data: { id: e.id } });
                      await router.invalidate();
                    })
                  }
                >
                  Noch einmal
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </ScrollTable>
    </section>
  );
}

export function LetzteEinkaeufe({ einkaeufe }: { einkaeufe: Einkauf[] }) {
  if (einkaeufe.length === 0) return null;
  return (
    <section className="card" aria-labelledby="einkauf-letzte">
      <h2 id="einkauf-letzte">Letzte Einkäufe</h2>
      <ScrollTable className="report-table stack-table">
        <thead>
          <tr>
            <th>Bestellung</th>
            <th>Tag</th>
            <th>Verkäufer</th>
            <th>Rechnung</th>
            <th className="num">Betrag</th>
          </tr>
        </thead>
        <tbody>
          {einkaeufe.map((e) => {
            const { text, ...look } = LOOK[e.status];
            return (
              <tr key={e.id}>
                <Angaben einkauf={e} />
                <td data-label="Rechnung">
                  {e.documentId ? (
                    <Link to="/belege/$id" params={{ id: e.documentId }}>
                      {e.rechnungsnummer || "Beleg öffnen"}
                    </Link>
                  ) : (
                    <Status {...look}>{text}</Status>
                  )}
                </td>
                <td className="num" data-label="Betrag">
                  {betrag(e)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </ScrollTable>
    </section>
  );
}
