import { formatEuro, isKommanditgesellschaft, KAPITALKONTEN, prozentText } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { z } from "zod";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { formatDate } from "../../lib/format.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { useAction } from "../../lib/use-action.ts";
import { GesellschafterKopf } from "../../openbuch/gesellschafter/Kopf.tsx";
import { OhneBilanz } from "../../openbuch/gesellschafter/OhneBilanz.tsx";
import { VertragDialog } from "../../openbuch/gesellschafter/VertragDialog.tsx";
import { type VerteilungDaten, VerteilungTabelle } from "../../openbuch/gesellschafter/VerteilungTabelle.tsx";
import { bucheVerteilungFn, getVerteilung, nimmVerteilungZurueckFn } from "../../server/functions/gesellschafter-kapital.ts";
import styles from "../../styles/auswertungen.css?url";

/* Ergebnis des Jahres auf die Gesellschafter verteilen und buchen (§ 120 HGB, § 709 Abs. 3 BGB) */

export const Route = createFileRoute("/_app/gesellschafter_/verteilung")({
  validateSearch: z.object({ jahr: z.number().int().min(2000).max(2100).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr }),
  loader: ({ deps }) => getVerteilung({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Gewinnverteilung") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: VerteilungPage,
});

function VerteilungPage() {
  const data = Route.useLoaderData();
  return (
    <>
      <GesellschafterKopf jahr={{ seite: "/gesellschafter/verteilung", year: data.year }} />
      {data.verteilung ? (
        <Verteilung key={data.year} data={data} daten={data.verteilung} />
      ) : (
        <OhneBilanz rechtsform={data.rechtsform} gesellschaft={data.gesellschaft} year={data.year} was="Eine Gewinnverteilung" />
      )}
    </>
  );
}

type Data = Awaited<ReturnType<typeof getVerteilung>>;

function Verteilung({ data, daten }: { data: Data; daten: VerteilungDaten }) {
  const router = useRouter();
  const buchen = useServerFn(bucheVerteilungFn);
  const zurueck = useServerFn(nimmVerteilungZurueckFn);
  const { busy, notice, run } = useAction();
  const [dialog, setDialog] = useState<"vertrag" | "zurueck" | null>(null);
  const neuLaden = () => router.invalidate({ sync: true });
  const gewinn = daten.ergebnis >= 0;
  const titel = daten.bilanz ? (gewinn ? "Jahresüberschuss" : "Jahresfehlbetrag") : gewinn ? "Gewinn laut EÜR" : "Verlust laut EÜR";
  const laeuft = daten.jahr.bis > data.heute;
  const { gebucht } = daten;
  const buche = () =>
    void run(
      async () => {
        await buchen({ data: daten.year });
        await neuLaden();
      },
      `Verteilung zum ${formatDate(daten.jahr.bis)} gebucht.`,
    );

  if (daten.rows.length < 2)
    return (
      <section className="card stack">
        <h2>Es fehlen Gesellschafter</h2>
        <p>Verteilen lässt sich ein Ergebnis erst mit mindestens zwei Gesellschaftern.</p>
        <div className="actions">
          <Link className="btn btn-primary" to="/gesellschafter">
            Gesellschafter eintragen
          </Link>
        </div>
      </section>
    );
  return (
    <div className="stack" style={{ gap: 24 }}>
      <NoticeBanner notice={notice} />
      <section className="card stack" aria-labelledby="ergebnis-heading">
        <div className="actions" style={{ justifyContent: "space-between" }}>
          <h2 id="ergebnis-heading" style={{ margin: 0 }}>
            {titel} <span className="amount">{formatEuro(Math.abs(daten.ergebnis))}</span>
          </h2>
          {!data.abgeschlossen && (
            <button type="button" className="btn" onClick={() => setDialog("vertrag")}>
              Verteilung ändern
            </button>
          )}
        </div>
        <Stand daten={daten} abgeschlossen={data.abgeschlossen} laeuft={laeuft} />
        <VerteilungTabelle daten={daten} />
        {!data.abgeschlossen && daten.bilanz && (
          <div className="actions">
            {gebucht && (
              <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setDialog("zurueck")}>
                Zurücknehmen
              </button>
            )}
            {!laeuft && daten.ergebnis !== 0 && !gebucht?.aktuell && daten.gewichtSumme > 0 && daten.fruehereOffen === 0 && (
              <button type="button" className="btn btn-primary" disabled={busy} onClick={buche}>
                {gebucht ? "Neu buchen" : "Verteilung buchen"}
              </button>
            )}
          </div>
        )}
      </section>
      <Regeln data={data} daten={daten} />
      {dialog === "vertrag" && <VertragDialog rechtsform={data.rechtsform} daten={daten} onClose={() => setDialog(null)} onDone={neuLaden} />}
      <ConfirmDialog
        open={dialog === "zurueck"}
        title={`Verteilung ${daten.year} zurücknehmen?`}
        confirmLabel="Zurücknehmen"
        danger
        onConfirm={() => {
          setDialog(null);
          void run(async () => {
            await zurueck({ data: daten.year });
            await neuLaden();
          }, "Verteilung zurückgenommen.");
        }}
        onClose={() => setDialog(null)}
      >
        <p>Die Buchungen werden storniert, die Kapitalkonten stehen danach wie vor der Verteilung.</p>
      </ConfirmDialog>
    </div>
  );
}

function Stand({ daten, abgeschlossen, laeuft }: { daten: VerteilungDaten; abgeschlossen: boolean; laeuft: boolean }) {
  const { gebucht } = daten;
  if (daten.quelle === "offen")
    return (
      <div className="banner banner-warn" role="status">
        <span>
          Seit der letzten Vereinbarung sind andere Gesellschafter beteiligt, die alten Anteile gelten nicht weiter. Trag mit „Verteilung ändern“ die Anteile
          für {daten.year} ein.
        </span>
      </div>
    );
  if (daten.fruehereOffen !== 0 && !abgeschlossen)
    return (
      <div className="banner banner-warn" role="status">
        <span>
          Aus früheren Jahren sind {formatEuro(Math.abs(daten.fruehereOffen))} {daten.fruehereOffen > 0 ? "Gewinn" : "Verlust"} noch nicht verteilt. Buche
          zuerst deren Verteilung, davon hängen die Konten in {daten.year} ab.
        </span>
      </div>
    );
  if (!daten.bilanz) return <p style={{ margin: 0 }}>Mit der EÜR wird nichts gebucht. Die Anteile gehen so in die Feststellung.</p>;
  if (gebucht && !gebucht.aktuell)
    return (
      <div className="banner banner-warn" role="status">
        <span>
          Gebucht sind {formatEuro(gebucht.betrag)}. Seitdem haben sich das Ergebnis, die Anteile oder die Konten geändert.
          {abgeschlossen ? " Das Jahr ist abgeschlossen." : " Buche die Verteilung neu."}
        </span>
      </div>
    );
  if (gebucht) return <p style={{ margin: 0 }}>Gebucht zum {formatDate(daten.jahr.bis)}.</p>;
  if (laeuft) return <p style={{ margin: 0 }}>Vorschau mit dem Stand von heute. Buchen kannst du die Verteilung ab dem {formatDate(daten.jahr.bis)}.</p>;
  if (daten.ergebnis === 0) return <p style={{ margin: 0 }}>Das Jahr hat weder Gewinn noch Verlust.</p>;
  return <p style={{ margin: 0 }}>Noch nicht gebucht. Vor dem Jahresabschluss muss die Verteilung gebucht sein.</p>;
}

const QUELLE: Record<VerteilungDaten["quelle"], string> = {
  jahr: "Die Anteile sind für dieses Jahr eingetragen.",
  vorjahr: "Die Anteile kommen aus dem Vorjahr.",
  offen: "Die Anteile sind neu einzutragen, weil die Gesellschafter gewechselt haben.",
  einlagen: "Ohne eingetragene Anteile gilt das Verhältnis der vereinbarten Einlagen; ohne Einlage gibt es keinen Anteil (§ 709 Abs. 3 BGB).",
  koepfe: "Ohne eingetragene Anteile und Einlagen bekommt jeder gleich viel (§ 709 Abs. 3 BGB).",
};

/** Die angewandten Regeln in Worten, damit sich der Rechenweg mit dem Vertrag vergleichen lässt */
function Regeln({ data, daten }: { data: Data; daten: VerteilungDaten }) {
  const { regel, seit } = daten.vertrag;
  const kg = isKommanditgesellschaft(data.rechtsform);
  const zinsAuf = !daten.bilanz ? "die vereinbarte Einlage" : regel.zinsBasis === "fest" ? "das eingezahlte feste Kapital" : "den ganzen Kapitalanteil";
  const vorweg = regel.zins > 0 || daten.vertrag.vorab.length > 0;
  return (
    <section className="card stack" aria-labelledby="regeln-heading">
      <h2 id="regeln-heading" style={{ margin: 0 }}>
        So ist gerechnet
      </h2>
      <ul style={{ margin: 0 }}>
        <li>{QUELLE[daten.quelle]}</li>
        {regel.zins > 0 && (
          <li>
            Zuerst {prozentText(regel.zins / 100)} % Zinsen auf {zinsAuf} zu Jahresbeginn.
          </li>
        )}
        {vorweg && (
          <li>
            {regel.nurAusGewinn
              ? "Zinsen und feste Beträge gibt es nur, soweit der Gewinn reicht; zuerst die Zinsen."
              : "Zinsen und feste Beträge gibt es auch ohne ausreichenden Gewinn; den höheren Verlust tragen alle nach Anteil."}
          </li>
        )}
        {daten.bilanz && (
          <li>
            Gewinne gehen {kg ? "bei persönlich Haftenden " : ""}auf: {KAPITALKONTEN[regel.gewinnVollhafter].vollhafter}
            {kg && `, bei Kommanditisten auf: ${KAPITALKONTEN[regel.gewinnTeilhafter].teilhafter}`}.
          </li>
        )}
        {kg && <li>Verluste eines Kommanditisten stehen auf seinem Verlustausgleichskonto. Spätere Gewinne füllen es zuerst wieder auf (§ 169 Abs. 1 HGB).</li>}
        {seit === null ? (
          <li>Ein Vertrag ist nicht eingetragen, es gilt die gesetzliche Verteilung (§ 120 HGB).</li>
        ) : (
          <li>Eingetragen seit {seit}, gilt bis zur nächsten Änderung.</li>
        )}
      </ul>
    </section>
  );
}
