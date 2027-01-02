import { bwaZeitraumText } from "@haben/core";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArchivKarte, BankKarte, DatevKarte, KontenKarte, ListenKarte, PruefungKarte } from "../../components/ExportKarten.tsx";
import { FreierZeitraum } from "../../components/FreierZeitraum.tsx";
import { zeitraeume } from "../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../components/Zeitraumwahl.tsx";
import { type ExportSuche, exportSuche, exportWahl } from "../../lib/export-auswahl.ts";
import { artZuCode, codeZuArt, HOECHSTENS_JAHRE, laufendesJahr, naheJahre, zeitraumSchritt } from "../../lib/jahre.ts";
import { siehtSeite } from "../../lib/rollen.ts";
import { ExportInAustausch } from "../../openbuch/austausch/ExportInAustausch.tsx";
import { DatevHinweis } from "../../openbuch/datev/DatevHinweis.tsx";
import { tabTitel } from "../../lib/tab-titel.ts";

/* Alle Downloads für Kanzlei, Prüfung und eigene Auswertung mit einem gemeinsamen Zeitraum (SB-043, SB-111 bis SB-119, SB-126) */

export const Route = createFileRoute("/_app/exporte")({
  validateSearch: exportSuche,
  head: () => ({ meta: [{ title: tabTitel("Exporte") }] }),
  component: ExportePage,
});

function ExportePage() {
  const suche = Route.useSearch();
  const { user, wirtschaftsjahr: wj } = Route.useRouteContext();
  const navigate = Route.useNavigate();
  const wahl = exportWahl(suche, wj);
  const { jahr, art, zeitraum } = wahl;
  const frei = art === "frei";
  const neu = (search: ExportSuche) => void navigate({ search });
  const schritt = (richtung: 1 | -1) => {
    const s = frei ? null : zeitraumSchritt({ jahr, code: artZuCode(art) }, richtung, wj);
    return s && { label: s.label, link: { to: "/exporte" as const, search: { jahr: s.ziel.jahr, zeitraum: codeZuArt(s.ziel.code) } } };
  };
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">Für Kanzlei, Prüfung und eigene Auswertung</div>
          <h1>Exporte {bwaZeitraumText(zeitraum)}</h1>
        </div>
        <div className="actions">
          <Zeitraumwahl label="Zeitraum wählen" zurueck={schritt(-1)} vor={schritt(1)}>
            <ZeitraumAuswahl
              label="Zeitraum"
              wert={art}
              optionen={[...zeitraeume(jahr, wj.beginnMonat), { value: "frei", label: "Von–bis" }]}
              onWahl={(wert) => neu(wert === "frei" ? { zeitraum: "frei", ...zeitraum } : { jahr, zeitraum: wert })}
            />
            <JahrAuswahl
              jahr={jahr}
              jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))}
              wj={wj}
              disabled={frei}
              onWahl={(j) => neu({ jahr: j, zeitraum: art })}
            />
          </Zeitraumwahl>
        </div>
      </div>
      {frei && <FreierZeitraum zeitraum={zeitraum} hoechstensJahre={HOECHSTENS_JAHRE} folgtAdresse onChange={(z) => neu({ zeitraum: "frei", ...z })} />}
      <DatevHinweis />
      <div className="exporte-karten">
        <DatevKarte wahl={wahl}>
          {siehtSeite(user.role, "/einstellungen") && (
            <>
              {" "}
              Belegbilder, Steuerschlüssel und Nachbuchungen stehen unter{" "}
              <Link to="/einstellungen" search={{ bereich: "export" }}>
                Einstellungen › Export
              </Link>
              .
            </>
          )}
        </DatevKarte>
        <BankKarte wahl={wahl} />
        <ListenKarte wahl={wahl} />
        <KontenKarte wahl={wahl} />
        <PruefungKarte wahl={wahl} />
        <ArchivKarte wahl={wahl} />
        <ExportInAustausch wahl={wahl} />
      </div>
    </>
  );
}
