import { tabTitel } from "../../../lib/tab-titel.ts";
import { FreierZeitraum } from "../../../components/FreierZeitraum.tsx";
import { DateiKnoepfe } from "../../../components/konten/KontenKopf.tsx";
import { zeitraeume } from "../../../components/Ledger.tsx";
import { JahrAuswahl, ZeitraumAuswahl, Zeitraumwahl } from "../../../components/Zeitraumwahl.tsx";
import { berichtsZeit } from "../../../openbuch/auswertungen/berichtszeit.ts";
import { RechtLink } from "../../../openbuch/rechte/use-recht.tsx";
import { NoticeBanner } from "../../../components/NoticeBanner.tsx";
import { grenzeText } from "../../../components/ListenFilter.tsx";
import { formatDate } from "../../../lib/format.ts";
import { artZuCode, codeZuArt, HOECHSTENS_JAHRE, laufendesJahr, naheJahre, zeitraumSchritt, zeitraumText } from "../../../lib/jahre.ts";
import { journalAdresse, type JournalSuche, journalSuche, type JournalWahl, journalWahl } from "../../../lib/journal-auswahl.ts";
import { menueGruppe } from "../../../lib/menue-gruppe.ts";
import { useAction } from "../../../lib/use-action.ts";
import { getJournal } from "../../../server/functions/journal.ts";
import styles from "../../../styles/auswertungen.css?url";
import { type WirtschaftsjahrEinstellung, wirtschaftsjahrNummer, bwaZeitraum, kalenderjahr } from "@haben/core";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { JournalFilter, useJournalFilter } from "./-journal-filterleiste.tsx";
import { JournalTabelle } from "./-journal-tabelle.tsx";

export const Route = createFileRoute("/_app/buchungen/")({
  validateSearch: journalSuche,
  loaderDeps: ({ search: { jahr, monat, zeitraum, von, bis, nach } }) => ({ jahr, monat, zeitraum, von, bis, nach }),
  loader: ({ deps, context }) => {
    const wahl = journalWahl(deps, context.wirtschaftsjahrBeginn, berichtsZeit(context));
    return getJournal({ data: { ...wahl.zeitraum, nach: deps.nach } }).then((entries) => ({ wahl, entries }));
  },
  head: () => ({ meta: [{ title: tabTitel("Buchungen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: JournalPage,
});

/** Über einen Monat hinaus zeigt die Tabelle nicht mehr; Filter, Summe und Dateien zählen alle */
const HOECHSTENS = 500;

/** Leerer Zeitraum: der Satz und, wie im Seitenkopf, nur für den Inhaber der Knopf zum Erfassen */
function JournalLeer({ inhaber, leistung }: { inhaber: boolean; leistung: boolean }) {
  return (
    <>
      <p className="muted" style={{ margin: 0 }}>
        {leistung ? "Keine Rechnung und kein Beleg hat hier sein Leistungsdatum." : "Hier stehen die festgeschriebenen Buchungen des Zeitraums."}
      </p>
      {inhaber && !leistung && (
        <RechtLink to="/buchungen/neu" className="btn btn-primary" style={{ alignSelf: "flex-start" }}>
          Buchung erfassen
        </RechtLink>
      )}
    </>
  );
}

const titelText = ({ jahr, art, zeitraum: { von, bis } }: JournalWahl, wj: WirtschaftsjahrEinstellung) =>
  art === "frei" ? `${formatDate(von)} bis ${formatDate(bis)}` : zeitraumText({ jahr, code: artZuCode(art) }, wj);

/** Ein Monat steht als Kalendermonat in der Adresse, wie ihn die Links von Rechnung, Beleg und Umsatz schreiben; auch vor der Gründung */
function inAdresse(jahr: number, art: string, { beginnMonat }: WirtschaftsjahrEinstellung): Pick<JournalSuche, "jahr" | "monat" | "zeitraum" | "von" | "bis"> {
  const frei = { von: undefined, bis: undefined };
  if (!art.startsWith("m")) return { ...frei, jahr, monat: undefined, zeitraum: art };
  const monat = artZuCode(art);
  return { ...frei, jahr: kalenderjahr(bwaZeitraum("monat", jahr, monat, { beginnMonat }).von), monat, zeitraum: undefined };
}

function ZeitraumImKopf({ wahl: { jahr, art, zeitraum }, wj }: { wahl: JournalWahl; wj: WirtschaftsjahrEinstellung }) {
  const navigate = useNavigate({ from: "/buchungen/" });
  // Die Filter bleiben beim Blättern stehen (DESIGN.md › Filter über Listen)
  const suche = Route.useSearch();
  const frei = art === "frei";
  const ziel = (schritt: 1 | -1) => {
    const s = frei ? null : zeitraumSchritt({ jahr, code: artZuCode(art) }, schritt, wj);
    return s && { label: s.label, link: { to: "/buchungen" as const, search: { ...suche, ...inAdresse(s.ziel.jahr, codeZuArt(s.ziel.code), wj) } } };
  };
  const gehe = (neu: Partial<JournalSuche>) => void navigate({ search: { ...suche, ...neu } });
  return (
    <Zeitraumwahl label="Zeitraum wählen" zurueck={ziel(-1)} vor={ziel(1)}>
      <ZeitraumAuswahl
        label="Zeitraum"
        wert={art}
        optionen={[...zeitraeume(jahr, wj.beginnMonat), { value: "frei", label: "Von–bis" }]}
        onWahl={(wert) => gehe(wert === "frei" ? { jahr: undefined, monat: undefined, zeitraum: "frei", ...zeitraum } : inAdresse(jahr, wert, wj))}
      />
      <JahrAuswahl jahr={jahr} jahre={naheJahre(jahr, laufendesJahr(wj.beginnMonat))} wj={wj} disabled={frei} onWahl={(j) => gehe(inAdresse(j, art, wj))} />
    </Zeitraumwahl>
  );
}

function JournalPage() {
  const { wahl, entries } = Route.useLoaderData();
  const { user, wirtschaftsjahr: wj } = Route.useRouteContext();
  const inhaber = user.role === "inhaber";
  const { notice, ...aktion } = useAction();
  const filter = useJournalFilter(entries);
  const suche = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { zeitraum, art, jahr } = wahl;
  const grenze = art.startsWith("m") ? undefined : HOECHSTENS;
  const imJahr = wirtschaftsjahrNummer(zeitraum.von, wj.beginnMonat) === wirtschaftsjahrNummer(zeitraum.bis, wj.beginnMonat);
  const auswahl = { ...suche, suche: filter.query || undefined, konto: filter.account || undefined, betrag: filter.amount || undefined };
  const { herkunft: _herkunft, steuer: _steuer, konto: _konto, betrag: _betrag, suche: _suche, ...ohneFilter } = suche;
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">{menueGruppe("/buchungen", inhaber)}</div>
          <h1>Buchungen {titelText(wahl, wj)}</h1>
        </div>
        <div className="actions">
          <ZeitraumImKopf wahl={wahl} wj={wj} />
          <DateiKnoepfe adresse={(format) => journalAdresse(format, wahl, auswahl)} />
          {inhaber && (
            <RechtLink to="/buchungen/neu" className="btn btn-primary">
              Buchung erfassen
            </RechtLink>
          )}
        </div>
      </div>
      <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px 20px" }}>
        <p className="muted small" style={{ margin: 0, maxWidth: 760 }}>
          {suche.nach
            ? "Rechnungen und Belege mit Leistungsdatum im Zeitraum, ohne ihre Zahlungen."
            : "Das Journal: alle festgeschriebenen Buchungen des Zeitraums."}
        </p>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={suche.nach === "leistung"}
            onChange={(e) => void navigate({ search: { ...suche, nach: e.target.checked ? "leistung" : undefined } })}
          />
          Nach Leistungsdatum
        </label>
      </div>
      {art === "frei" && (
        <FreierZeitraum
          zeitraum={zeitraum}
          hoechstensJahre={HOECHSTENS_JAHRE}
          folgtAdresse
          onChange={(z) => void navigate({ search: { ...suche, zeitraum: "frei", ...z } })}
        />
      )}
      <NoticeBanner notice={notice} />
      {entries.length > 0 && <JournalFilter filter={filter} gesamt={entries.length} />}
      <section className="card" aria-label="Buchungen">
        {entries.length === 0 ? (
          <JournalLeer inhaber={inhaber} leistung={suche.nach === "leistung"} />
        ) : (
          <JournalTabelle
            entries={filter.gefiltert}
            period={art === "frei" && imJahr ? { jahr, ...zeitraum } : { jahr, zeitraum: art === "frei" ? "jahr" : art }}
            rolle={user.role}
            aktion={aktion}
            zuruecksetzen={filter.zuruecksetzen}
            ohneFilter={ohneFilter}
            hoechstens={grenze}
            mitLeistung={suche.nach === "leistung"}
          />
        )}
        {grenze && filter.gefiltert.length > grenze && (
          <p className="small muted" style={{ margin: 0 }}>
            {grenzeText(grenze, filter.gefiltert.length, ["Buchung", "Buchungen"])}
          </p>
        )}
      </section>
    </>
  );
}
