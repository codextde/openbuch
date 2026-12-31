import { AUSLAND_ARTEN, datumText, kalenderjahr } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { KartenKopf } from "../../../components/lohn/KartenKopf.tsx";
import { AuslandDialog, type Eintrag } from "../../../components/lohn-ausland/AuslandDialog.tsx";
import { Status } from "../../../components/Status.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getAusland } from "../../../server/functions/lohn-ausland.ts";
import styles from "../../../styles/auswertungen.css?url";

/* Beschäftigte mit Bezug zum Ausland: Wohnsitz, Freistellung, Grenzgänger aus der Schweiz (docs/lohn-ausland.md) */

export const Route = createFileRoute("/_app/lohn/ausland")({
  loader: () => getAusland(),
  head: () => ({ meta: [{ title: tabTitel("Beschäftigte mit Wohnsitz im Ausland") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: AuslandPage,
});

const zeit = (e: Eintrag) => (e.bis ? `${datumText(e.von)} bis ${datumText(e.bis)}` : `seit ${datumText(e.von)}`);

function Zustand({ e, heute }: { e: Eintrag; heute: string }) {
  if (e.grenze !== null && e.nichtrueckkehrtage > e.grenze)
    return (
      <Status tone="warn" emphasis="notice">
        Kein Grenzgänger mehr
      </Status>
    );
  if (e.endet)
    return (
      <Status tone="warn" emphasis="notice">
        {e.endet < heute ? "Abgelaufen" : "Läuft aus"}
      </Status>
    );
  if (e.von > heute) return <Status tone="info">Gilt später</Status>;
  return e.bis !== null && e.bis < heute ? <Status>Beendet</Status> : <Status tone="ok">Gilt</Status>;
}

/** Angaben für Gre-3, den Nachweis der Nichtrückkehr; nur nötig, wenn die Grenze überschritten ist */
function Gre3({ e }: { e: Eintrag }) {
  return (
    <section className="card stack" aria-label={`Vordruck Gre-3 für ${e.name}`}>
      <KartenKopf id={`gre3-${e.id}`} titel={`Vordruck Gre-3 für ${e.name}, ${kalenderjahr(e.von)}`} />
      <p style={{ margin: 0 }}>
        {e.nichtrueckkehrtage} Tage ohne Rückkehr sind mehr als die erlaubten {e.grenze}. Seitdem gilt die normale Lohnsteuer für das ganze Jahr. Schon
        festgeschriebene Monate stehen unter <Link to="/lohn/korrekturen">Korrekturen</Link>. Bestätige die Tage nach Ablauf des Jahres auf dem Vordruck Gre-3
        und lass ihn von deinem Finanzamt prüfen.
      </p>
      <dl className="facts">
        <dt>Arbeitnehmer</dt>
        <dd>
          {e.name}, geboren am {datumText(e.geburtsdatum)}
        </dd>
        <dt>Beschäftigt im Jahr</dt>
        <dd>{zeit(e)}</dd>
        <dt>Tage ohne Rückkehr an den Wohnsitz</dt>
        <dd>{e.nichtrueckkehrtage}</dd>
      </dl>
    </section>
  );
}

function AuslandPage() {
  const { eintraege, personen, heute } = Route.useLoaderData();
  const [offen, setOffen] = useState<{ eintrag: Eintrag | null } | null>(null);
  return (
    <>
      <div className="page-head">
        <div>
          <p className="small" style={{ margin: 0 }}>
            <Link to="/lohn">Lohn</Link>
          </p>
          <h1>Ausland</h1>
          <p className="muted" style={{ margin: 0 }}>
            Wer im Ausland wohnt oder dort arbeitet, zahlt oft keine oder weniger deutsche Lohnsteuer. Dafür brauchst du die passende Bescheinigung.
          </p>
        </div>
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => setOffen({ eintrag: null })}>
            Eintragen
          </button>
        </div>
      </div>
      <div className="stack">
        <section className="card stack" aria-labelledby="ausland-heading">
          <KartenKopf id="ausland-heading" titel="Wohnsitz und Bescheinigungen" />
          {eintraege.length === 0 ? (
            <p className="muted" style={{ margin: 0 }}>
              Noch nichts eingetragen. Ohne Eintrag gilt die normale Lohnsteuer.
            </p>
          ) : (
            <ul className="lohn-verlauf">
              {eintraege.map((e) => (
                <li key={e.id}>
                  <div>
                    <strong>{e.name}</strong>
                    <p className="small">
                      {AUSLAND_ARTEN[e.art]}. {e.land}, {zeit(e)}
                      {e.grenze !== null && `, ${e.nichtrueckkehrtage} von höchstens ${e.grenze} Tagen ohne Rückkehr`}
                    </p>
                    {e.endet && <p className="small">Fordere die neue Bescheinigung an. Ab {datumText(e.endet)} gilt sonst wieder die normale Lohnsteuer.</p>}
                  </div>
                  <div className="actions">
                    <Zustand e={e} heute={heute} />
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setOffen({ eintrag: e })}>
                      Ändern<span className="visually-hidden">: {e.name}</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        {eintraege
          .filter((e) => e.grenze !== null && e.nichtrueckkehrtage > e.grenze)
          .map((e) => (
            <Gre3 key={e.id} e={e} />
          ))}
        <section className="card stack" aria-labelledby="a1-heading">
          <KartenKopf id="a1-heading" titel="Arbeit im EU-Ausland">
            <Link to="/sv-meldeportal" className="btn btn-sm">
              A1 vorbereiten
            </Link>
          </KartenKopf>
          <p style={{ margin: 0 }}>
            Schickst du jemanden in einen anderen EU-Staat, auch nur für einen Tag, brauchst du vorher die A1-Bescheinigung. Trag die Reise im SV-Meldeportal
            als Anlass ein; OpenBuch stellt die Angaben für den Antrag zusammen.
          </p>
          <p className="small muted" style={{ margin: 0 }}>
            Arbeitet jemand regelmäßig von zu Hause im Ausland, kann dort die Sozialversicherung gelten. Das rechnet OpenBuch nicht.
          </p>
        </section>
      </div>
      {offen && <AuslandDialog key={offen.eintrag?.id ?? "neu"} personen={personen} eintrag={offen.eintrag} onClose={() => setOffen(null)} />}
    </>
  );
}
