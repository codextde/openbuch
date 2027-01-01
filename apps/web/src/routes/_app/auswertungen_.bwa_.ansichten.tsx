import { AuswertungenReiter } from "../../openbuch/auswertungen/Reiter.tsx";
import { bwaZeitraumText } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { BwaAnsichtTabelle, BwaAnsichtWechsel } from "../../components/BwaAnsichten.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { BWA_ANSICHT_NAME, type BwaAnsichtSuche, bwaAnsichtExport, bwaAnsichtSuche } from "../../lib/bwa-ansichten.ts";
import { artZuCode, codeZuArt, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { darf } from "../../lib/rollen.ts";
import { tabTitel } from "../../lib/tab-titel.ts";
import { getBwaAnsicht } from "../../server/functions/bwa.ts";
import type { BwaAnsichtZeile } from "../../server/modules/auswertungen/index.ts";
import styles from "../../styles/auswertungen.css?url";
import planStyles from "../../styles/plan.css?url";

/*
 * Weitere Ansichten der BWA: Anteile, Jahresübersicht, Rückschau, Plan und Ist, Leistung und Zahlung. Die Auswahl steht in der
 * Adresse (lib/bwa-ansichten.ts, auch für den Export); ein Betrag führt zur Zeile der BWA mit ihren Buchungen.
 */

export const Route = createFileRoute("/_app/auswertungen_/bwa_/ansichten")({
  validateSearch: bwaAnsichtSuche,
  loaderDeps: ({ search: { leer: _leer, ...deps } }) => deps,
  loader: ({ deps }) => getBwaAnsicht({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("BWA") }], links: [styles, planStyles].map((href) => ({ rel: "stylesheet", href })) }),
  component: AnsichtenPage,
});

const WOZU = {
  anteile: "Jede Zeile auch in Prozent der Erlöse bzw. der Leistung und in Prozent der Kosten.",
  jahr: "Alle Monate oder Quartale seit Beginn des Wirtschaftsjahres nebeneinander.",
  rueckschau: "Zwölf Monate oder vier Quartale bis zum gewählten Zeitraum, auch über den Jahreswechsel.",
  plan: "Was gebucht ist, neben dem Plan des Jahres.",
  leistung: "Vom Ergebnis nach dem Tag der Leistung zum Ergebnis nach Zahlung, das die EÜR zeigt.",
} as const;

const gezeigt = (zeilen: BwaAnsichtZeile[], leer: boolean) => zeilen.filter((z) => leer || z.art !== "zeile" || z.werte.some((wert) => wert));

function AnsichtenPage() {
  const { wahl, bericht } = Route.useLoaderData();
  const { user, wirtschaftsjahr: wj } = Route.useRouteContext();
  const { leer } = Route.useSearch();
  const navigate = Route.useNavigate();
  const { jahr, art } = wahl;
  const { ansicht, form, hindernis, spalten } = bericht;
  const suche = { ansicht, jahr, zeitraum: art, leer };
  const neu = (s: Partial<BwaAnsichtSuche>) => void navigate({ search: { ...suche, ...s } });
  const schritt = (richtung: 1 | -1) => {
    const s = zeitraumSchritt({ jahr, code: artZuCode(art) }, richtung, wj);
    const search = s && { ...suche, jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) };
    return s && search ? { label: s.label, link: { to: "/auswertungen/bwa/ansichten" as const, search } } : null;
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/auswertungen" search={{ jahr }}>
              Auswertungen
            </Link>{" "}
            › {BWA_ANSICHT_NAME[ansicht]}
          </div>
          <h1>BWA {bwaZeitraumText(wahl.zeitraum)}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl label="Zeitraum wählen" zurueck={schritt(-1)} vor={schritt(1)}>
            <ZeitraumAuswahl label="Zeitraum" wert={art} optionen={zeitraeume(jahr, wj.beginnMonat)} onWahl={(zeitraum) => neu({ zeitraum })} />
            <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))} wj={wj} onWahl={(j) => neu({ jahr: j })} />
          </Zeitraumwahl>
          {!hindernis &&
            (["csv", "pdf"] as const).map((format) => (
              <a key={format} className="btn" href={bwaAnsichtExport(format, { ...wahl, ansicht }, leer === 1)} download>
                {format.toUpperCase()}
              </a>
            ))}
        </div>
      </div>
      <AuswertungenReiter aktiv="bwa" jahr={jahr} />
      <BwaAnsichtWechsel aktiv={ansicht} form={form} jahr={jahr} zeitraum={art} leer={leer} />
      <section className="card">
        <div className="chart-head bwa-kopf">
          <h2>{BWA_ANSICHT_NAME[ansicht]}</h2>
          {!hindernis && (
            <label className="checkbox">
              <input type="checkbox" checked={leer === 1} onChange={(e) => neu({ leer: e.target.checked ? 1 : undefined })} />
              Leere Zeilen anzeigen
            </label>
          )}
        </div>
        <p className="small muted">{WOZU[ansicht]}</p>
        {hindernis === "wechsel" && (
          <p role="note">In diesen Zeitraum fällt ein Wechsel der Gewinnermittlung. EÜR- und Bilanzjahre lassen sich nur getrennt zeigen.</p>
        )}
        {hindernis === "ohnePlan" && (
          <p>
            Für dieses Jahr gibt es keinen Plan.{" "}
            <Link to="/auswertungen/planung" search={{ jahr }}>
              {darf(user.role, "inhaber") ? "Plan anlegen" : "Planung öffnen"}
            </Link>
          </p>
        )}
        {!hindernis && <BwaAnsichtTabelle titel={BWA_ANSICHT_NAME[ansicht]} spalten={spalten} zeilen={gezeigt(bericht.zeilen, leer === 1)} einstellung={wj} />}
        {bericht.hinweise.map((hinweis) => (
          <p key={hinweis} className="small muted">
            {hinweis}
          </p>
        ))}
      </section>
      {bericht.ust.length > 0 && (
        <section className="card">
          <h2>Umsatzsteuer aus Verkäufen</h2>
          <p className="small muted">Fällig wird sie bei Ist-Versteuerung mit der Zahlung, bei Soll-Versteuerung mit der Leistung.</p>
          <BwaAnsichtTabelle titel="Umsatzsteuer aus Verkäufen" spalten={spalten} zeilen={bericht.ust} einstellung={wj} />
        </section>
      )}
    </>
  );
}
