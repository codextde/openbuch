import { formatEuro } from "@haben/core";
import { createFileRoute, Link, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";
import { tabTitel } from "../../lib/tab-titel.ts";
import { GesellschafterKopf } from "../../openbuch/gesellschafter/Kopf.tsx";
import { KommanditistenKarte } from "../../openbuch/gesellschafter/KommanditistenKarte.tsx";
import { OhneBilanz } from "../../openbuch/gesellschafter/OhneBilanz.tsx";
import { SondervermoegenKarte } from "../../openbuch/gesellschafter/SondervermoegenKarte.tsx";
import { SteuerangabenDialog } from "../../openbuch/gesellschafter/SteuerangabenDialog.tsx";
import { type Steuern, Steuertabelle, type Steuerzeile } from "../../openbuch/gesellschafter/Steuertabelle.tsx";
import { VerguetungenKarte } from "../../openbuch/gesellschafter/VerguetungenKarte.tsx";
import { getGesellschafterSteuern } from "../../server/functions/gesellschafter-steuer.ts";
import styles from "../../styles/auswertungen.css?url";

/* Gesonderte und einheitliche Feststellung (§ 180 Abs. 1 Satz 1 Nr. 2 Buchst. a AO) als Aufstellung und Übergabe */

export const Route = createFileRoute("/_app/gesellschafter_/steuern")({
  validateSearch: z.object({ jahr: z.number().int().min(2000).max(2100).optional().catch(undefined) }),
  loaderDeps: ({ search }) => ({ jahr: search.jahr }),
  loader: ({ deps }) => getGesellschafterSteuern({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Steuern der Gesellschafter") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: SteuernPage,
});

function SteuernPage() {
  const data = Route.useLoaderData();
  const router = useRouter();
  const neuLaden = () => router.invalidate({ sync: true });
  const { steuern } = data;
  const laeuft = steuern !== null && steuern.jahr.bis > data.heute;
  return (
    <>
      <GesellschafterKopf jahr={{ seite: "/gesellschafter/steuern", year: data.year }} />
      {!steuern ? (
        <OhneBilanz rechtsform={data.rechtsform} gesellschaft={data.gesellschaft} year={data.year} was="Eine Feststellung" />
      ) : steuern.gewichtSumme === 0 ? (
        <OhneAnteile bilanz={data.bilanz} year={data.year} gesellschafter={steuern.rows.length} />
      ) : (
        <div className="stack" style={{ gap: 24 }}>
          <Feststellung key={data.year} steuern={steuern} laeuft={laeuft} neuLaden={neuLaden} />
          <VerguetungenKarte steuern={steuern} offen={!data.abgeschlossen} tag={laeuft ? data.heute : steuern.jahr.bis} onDone={neuLaden} />
          <KommanditistenKarte steuern={steuern} />
          <SondervermoegenKarte key={`vermoegen-${data.year}`} steuern={steuern} onDone={neuLaden} />
        </div>
      )}
    </>
  );
}

/** Ohne Schlüssel gibt es keine Anteile; er entsteht mit EÜR in der Jahreserklärung, mit Bilanz aus den Gesellschaftern */
function OhneAnteile({ bilanz, year, gesellschafter }: { bilanz: boolean; year: number; gesellschafter: number }) {
  return (
    <section className="card stack">
      <h2>{gesellschafter < 2 ? "Es fehlen Gesellschafter" : `Anteile für ${year} fehlen`}</h2>
      <p>Was auf wen entfällt, steht hier, sobald mindestens zwei Gesellschafter und ihre Anteile eingetragen sind.</p>
      <div className="actions">
        {gesellschafter < 2 || bilanz ? (
          <Link className="btn btn-primary" to="/gesellschafter">
            Gesellschafter eintragen
          </Link>
        ) : (
          <Link className="btn btn-primary" to="/jahreserklaerung/$jahr" params={{ jahr: String(year) }} hash="feststellung">
            Anteile eintragen
          </Link>
        )}
      </div>
    </section>
  );
}

function Feststellung({ steuern, laeuft, neuLaden }: { steuern: Steuern; laeuft: boolean; neuLaden: () => Promise<unknown> }) {
  const [angaben, setAngaben] = useState<Steuerzeile | null>(null);
  const { year, bilanz, gewinn, ergebnis } = steuern;
  const datei = (format: string) => `/api/gesellschafter/feststellung/${format}?jahr=${year}`;
  return (
    <section className="card stack" aria-labelledby="feststellung-heading">
      <h2 id="feststellung-heading" style={{ margin: 0 }}>
        Feststellung {year}
      </h2>
      <p style={{ margin: 0 }}>
        Das Finanzamt stellt für die Gesellschaft fest, was auf wen entfällt; jeder versteuert seinen Teil selbst. OpenBuch sendet diese Erklärung nicht. Gib
        die Übergabe deiner Steuerberatung oder übertrage die Werte in Mein ELSTER (ESt 1 B).
      </p>
      {bilanz && (
        <p style={{ margin: 0 }}>
          Steuerlicher Gewinn der Gesellschaft: <strong className="num">{formatEuro(gewinn)}</strong>
          {gewinn !== ergebnis && ` (laut Bilanz ${formatEuro(ergebnis)}, der Rest sind steuerliche Korrekturen)`}
        </p>
      )}
      {laeuft && (
        <p className="small muted" style={{ margin: 0 }}>
          Das Jahr läuft noch, die Beträge sind der Stand von heute.
        </p>
      )}
      <Steuertabelle steuern={steuern} onAngaben={bilanz ? setAngaben : null} />
      <div className="actions">
        <a className="btn" href={datei("csv")} download>
          Als CSV
        </a>
        <a className="btn btn-primary" href={datei("pdf")} download>
          Übergabe als PDF
        </a>
      </div>
      {angaben && <SteuerangabenDialog zeile={angaben} year={year} onClose={() => setAngaben(null)} onDone={neuLaden} />}
    </section>
  );
}
