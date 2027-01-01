import { bwaZeitraumText, kalenderjahr } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { type ReactNode, useId, useState } from "react";
import { EXPORT_HEADER, downloadFrom } from "../lib/download.ts";
import { type ExportWahl, datevZeitraum, exportAdresse } from "../lib/export-auswahl.ts";
import { useAction } from "../lib/use-action.ts";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";

function Karte({ titel, text, children }: { titel: string; text: ReactNode; children: ReactNode }) {
  const id = useId();
  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{titel}</h2>
      <p className="small muted" style={{ margin: 0 }}>
        {text}
      </p>
      {children}
    </section>
  );
}

/** Knöpfe, die eine Datei holen: Ein leerer Zeitraum oder eine Ablehnung steht als Meldung in der Karte statt als leere Seite */
function Dateien({ dateien }: { dateien: { label: string; url: string; name: string; headers?: Record<string, string> }[] }) {
  const { busy, notice, setNotice, run } = useAction();
  const [laedt, setLaedt] = useState<string | null>(null);
  return (
    <>
      <div className="actions">
        {dateien.map(({ label, url, name, headers }) => (
          <button
            key={label}
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => {
              setLaedt(label);
              void run(async () => {
                const hinweis = await downloadFrom(url, name, headers);
                if (hinweis) setNotice({ tone: "info", text: hinweis });
              });
            }}
          >
            {busy && laedt === label ? "Wird erstellt …" : label}
          </button>
        ))}
      </div>
      <NoticeBanner notice={notice} />
    </>
  );
}

const UMSAETZE = [
  { value: "alle", label: "Alle" },
  { value: "offene", label: "Nur nicht zugeordnete" },
] as const;

const BASIS = [
  { value: "beleg", label: "Belegdatum" },
  { value: "zahlung", label: "Tag der Zahlung" },
] as const;

export function DatevKarte({ wahl, children }: { wahl: ExportWahl; children?: ReactNode }) {
  const zeitraum = datevZeitraum(wahl);
  return (
    <Karte titel="DATEV" text={<>Buchungsstapel für die Kanzlei, mit Berater- und Mandantennummer aus den Einstellungen.{children}</>}>
      {zeitraum === null ? (
        <p className="small" style={{ margin: 0 }}>
          Ein Buchungsstapel umfasst einen Monat, ein Quartal oder ein Jahr. Wähle oben so einen Zeitraum.
        </p>
      ) : (
        <Dateien
          dateien={[
            {
              label: "Buchungsstapel",
              url: `/api/datev/${wahl.jahr}${zeitraum ? `?zeitraum=${zeitraum}` : ""}`,
              name: `EXTF_Buchungsstapel_${zeitraum ? `${wahl.jahr}-${zeitraum}` : wahl.jahr}.csv`,
              headers: { [EXPORT_HEADER]: "1" },
            },
          ]}
        />
      )}
    </Karte>
  );
}

export function BankKarte({ wahl: { zeitraum } }: { wahl: ExportWahl }) {
  const [auswahl, setAuswahl] = useState<(typeof UMSAETZE)[number]["value"]>("alle");
  return (
    <Karte
      titel="Bankumsätze"
      text="Je Konto eine CSV-Datei, mit deutscher oder österreichischer IBAN dazu die Datei zum Einlesen in DATEV. Private Konten sind nicht dabei."
    >
      <Optionsfelder label="Umsätze" options={UMSAETZE} value={auswahl} onChange={setAuswahl} />
      <Dateien
        dateien={[
          { label: "Bankumsätze (ZIP)", url: exportAdresse("bankumsaetze", zeitraum, auswahl === "offene" ? { offene: "1" } : {}), name: "Bankumsaetze.zip" },
        ]}
      />
    </Karte>
  );
}

export function ListenKarte({ wahl: { zeitraum } }: { wahl: ExportWahl }) {
  const [nach, setNach] = useState<(typeof BASIS)[number]["value"]>("beleg");
  return (
    <Karte
      titel="Rechnungen und Belege"
      text="Listen für die Tabellenkalkulation mit Beträgen, Zahlungen und offenem Rest, oder alles zusammen mit den Dateien."
    >
      <Optionsfelder label="Zeitraum nach" options={BASIS} value={nach} onChange={setNach} />
      <Dateien
        dateien={[
          { label: "Rechnungen (CSV)", url: exportAdresse("rechnungen", zeitraum, { nach }), name: "Rechnungsliste.csv" },
          { label: "Belege (CSV)", url: exportAdresse("belege", zeitraum, { nach }), name: "Belegliste.csv" },
        ]}
      />
      <div className="actions">
        <a className="btn" href={exportAdresse("dateien", zeitraum, { nach })} download>
          Beides mit Dateien (ZIP)
        </a>
      </div>
    </Karte>
  );
}

export function KontenKarte({ wahl: { jahr, art, zeitraum } }: { wahl: ExportWahl }) {
  const saldenliste = art === "frei" ? `von=${zeitraum.von}&bis=${zeitraum.bis}` : `zeitraum=${art}`;
  return (
    <Karte titel="Konten" text="Salden aller Konten oder jede Buchung je Konto mit laufendem Saldo, für Sachkonten oder für Kunden und Lieferanten.">
      <Dateien
        dateien={[
          { label: "Saldenliste (CSV)", url: `/api/konten/${jahr}?${saldenliste}`, name: "Saldenliste.csv" },
          { label: "Kontenblätter (CSV)", url: exportAdresse("kontenblaetter", zeitraum), name: "Kontenblaetter.csv" },
          { label: "Kunden und Lieferanten (CSV)", url: exportAdresse("kontaktkonten", zeitraum), name: "Kontaktkonten.csv" },
        ]}
      />
    </Karte>
  );
}

export function PruefungKarte({ wahl: { art, zeitraum } }: { wahl: ExportWahl }) {
  const [dateien, setDateien] = useState(true);
  const [anlagen, setAnlagen] = useState(true);
  const [protokoll, setProtokoll] = useState(false);
  const hinweis = useId();
  const ganzesJahr = art === "jahr";
  const haken = [
    { label: "Originaldateien der Rechnungen und Belege", an: dateien, setzen: setDateien },
    { label: "Anlagenverzeichnis", an: anlagen && ganzesJahr, setzen: setAnlagen, gesperrt: !ganzesJahr },
    { label: "Änderungsprotokoll", an: protokoll, setzen: setProtokoll },
  ];
  return (
    <Karte
      titel="Betriebsprüfung"
      text="Nur was in den Zeitraum der Prüfung gehört: Journal, Salden, Konten, Kunden, Lieferanten, Rechnungen mit Positionen und Belege, mit Beschreibungsdatei (index.xml) für die Prüfsoftware."
    >
      <div className="stack" style={{ gap: 8 }}>
        {haken.map(({ label, an, setzen, gesperrt }) => (
          <div key={label} className={gesperrt ? "checkbox-hinted" : undefined}>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={an}
                disabled={gesperrt}
                aria-describedby={gesperrt ? hinweis : undefined}
                onChange={(e) => setzen(e.target.checked)}
              />
              {label}
            </label>
            {gesperrt && (
              <span id={hinweis} className="field-hint">
                Das Anlagenverzeichnis gibt es nur für ein ganzes Jahr.
              </span>
            )}
          </div>
        ))}
      </div>
      <div className="actions">
        <a
          className="btn"
          href={exportAdresse("pruefung", zeitraum, {
            ...(dateien ? { dateien: "1" as const } : {}),
            ...(anlagen && ganzesJahr ? { anlagen: "1" as const } : {}),
            ...(protokoll ? { protokoll: "1" as const } : {}),
          })}
          download
        >
          Prüfungsdaten {bwaZeitraumText(zeitraum, true)} (ZIP)
        </a>
      </div>
    </Karte>
  );
}

/** Weg zur Seite „Exporte“ in Einstellungen › Export */
export function ExporteHinweis() {
  return (
    <Karte
      titel="Exporte für einen Zeitraum"
      text="Bankumsätze, Listen, Kontenblätter und Daten für die Betriebsprüfung für Monat, Quartal, Jahr oder freie Tage."
    >
      <div className="actions">
        <Link className="btn" to="/exporte">
          Exporte öffnen
        </Link>
      </div>
    </Karte>
  );
}

/** Das Archiv folgt dem Kalenderjahr, in dem der gewählte Zeitraum endet (§ 147 Abs. 4 AO) */
export function ArchivKarte({ wahl: { zeitraum } }: { wahl: ExportWahl }) {
  const jahr = kalenderjahr(zeitraum.bis);
  return (
    <Karte titel="Jahresarchiv" text="Alles aus einem Kalenderjahr mit Originalen, Tabellen, Protokoll und Prüfsummen, zum Aufbewahren.">
      <div className="actions">
        <a className="btn" href={`/api/export/${jahr}`} download>
          Jahresarchiv {jahr} (ZIP)
        </a>
      </div>
    </Karte>
  );
}
