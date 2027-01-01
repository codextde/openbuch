import { useRouteContext, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useId, useState, type MouseEvent } from "react";
import { datevVorgabe, type KanzleiEmpfehlung } from "../openbuch/austausch/empfehlung.ts";
import { EmpfehlungHinweis } from "../openbuch/austausch/EmpfehlungHinweis.tsx";
import { InAustauschLegen } from "../openbuch/austausch/InAustauschLegen.tsx";
import { datevZeitraumZuArt } from "../lib/datev-zeitraum.ts";
import { EXPORT_HEADER, downloadFrom } from "../lib/download.ts";
import { fokusWoanders } from "../lib/fokus-woanders.ts";
import { errorMessage, formatDate } from "../lib/format.ts";
import { jahrText, laufendesJahr, monateImJahr } from "../lib/jahre.ts";
import type { useAction } from "../lib/use-action.ts";
import { getDatevSteuerVorschau } from "../server/functions/datev-export.ts";
import { DatevBelegpaket } from "./datev/DatevBelegpaket.tsx";
import { DatevEroeffnungswerte } from "./datev/DatevEroeffnungswerte.tsx";
import { DatevNachbuchungen, DatevOffenHinweis, useDatevOffenes } from "./datev/DatevHinweise.tsx";
import { DatevExportStand } from "./DatevExportStand.tsx";
import { Field } from "./Field.tsx";
import { buchungZiel } from "./Ledger.tsx";
import { NewTabLink } from "./NewTabLink.tsx";
import { NoticeBanner } from "./NoticeBanner.tsx";
import { Optionsfelder } from "./Optionsfelder.tsx";
import { TrimmedList } from "./TrimmedList.tsx";

const QUARTALE = [
  ["Q1", "1. Quartal"],
  ["Q2", "2. Quartal"],
  ["Q3", "3. Quartal"],
  ["Q4", "4. Quartal"],
] as const;

const STEUER = [
  { value: "getrennt", label: "Getrennte Zeilen" },
  { value: "schluessel", label: "Mit Steuerschlüssel" },
] as const;

type Vorschau = Awaited<ReturnType<typeof getDatevSteuerVorschau>>;

/** Jahr, Zeitraum und Steuerdarstellung gelten nur für diesen Download. */
export function DatevDownload({
  years,
  aktuellesJahr,
  saved,
  run,
  notice,
  setNotice,
  empfehlung,
}: {
  years: number[];
  aktuellesJahr: number;
  saved: boolean;
  empfehlung?: KanzleiEmpfehlung | undefined;
} & Pick<ReturnType<typeof useAction>, "run" | "notice" | "setNotice">) {
  const { wirtschaftsjahr, wirtschaftsjahrBeginn, heute, berichtsTag } = useRouteContext({ from: "/_app" });
  const [vorgabe] = useState(() => datevVorgabe(empfehlung, years, heute, wirtschaftsjahrBeginn));
  const [year, setYear] = useState(vorgabe.year ?? Math.min(aktuellesJahr, laufendesJahr(wirtschaftsjahrBeginn, berichtsTag)));
  const [zeitraumKey, setZeitraumKey] = useState(vorgabe.key);
  const [steuer, setSteuer] = useState<(typeof STEUER)[number]["value"]>(vorgabe.steuer);
  const [belege, setBelege] = useState(false);
  const [exporte, setExporte] = useState(0);
  const [versuch, setVersuch] = useState(0);
  const period = datevZeitraumZuArt(zeitraumKey) ?? "jahr";
  const hint = useId();
  const filename = `EXTF_Buchungsstapel_${zeitraumKey ? `${year}-${zeitraumKey}` : year}.csv`;
  const query = new URLSearchParams({ ...(zeitraumKey ? { zeitraum: zeitraumKey } : {}), ...(belege ? { belege: "1" } : {}) }).toString();
  const href = query ? `/api/datev/${year}?${query}` : `/api/datev/${year}`;
  const offenes = useDatevOffenes(year, zeitraumKey, exporte);

  function onDownload(event: MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    const link = event.currentTarget;
    void run(async () => {
      const hinweis = await downloadFrom(link.href, filename, { [EXPORT_HEADER]: "1" });
      setExporte((n) => n + 1);
      if (hinweis) setNotice({ tone: "info", text: hinweis });
    }).then((ok) => {
      if (ok || steuer !== "schluessel") return;
      if (!fokusWoanders(link)) setNotice((meldung) => meldung && { ...meldung, fokus: true });
      setVersuch((n) => n + 1);
    });
  }

  function download(stand?: string) {
    const url = stand ? `${href}${query ? "&" : "?"}steuerStand=${stand}` : href;
    return (
      <div className="actions">
        <a className="btn btn-primary" href={url} download={filename} onClick={onDownload}>
          Buchungsstapel herunterladen
        </a>
        <InAustauschLegen url={url} filename={filename} headers={{ [EXPORT_HEADER]: "1" }} onFertig={() => setExporte((n) => n + 1)} />
      </div>
    );
  }

  return (
    <>
      <EmpfehlungHinweis empfehlung={empfehlung} />
      <div className="form-grid" style={{ borderTop: "1px solid var(--line)", paddingTop: 16 }}>
        <Field label="Jahr">
          {(control) => (
            <select {...control} value={year} onChange={(e) => setYear(Number(e.target.value))}>
              {years.map((y) => (
                <option key={y} value={y}>
                  {jahrText(y, wirtschaftsjahr)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <ZeitraumFeld year={year} value={zeitraumKey} onChange={setZeitraumKey} />
      </div>
      <div className="field-group">
        <Optionsfelder label="Umsatzsteuer im Buchungsstapel" options={STEUER} value={steuer} onChange={setSteuer} describedBy={hint} />
        <p className="field-hint" id={hint}>
          {steuer === "getrennt"
            ? "Wenn du die Voranmeldung aus Haben sendest, reichen getrennte Zeilen. Für die Voranmeldung in DATEV fehlen der Kanzlei dabei Bemessungsgrundlagen."
            : "Wenn die Kanzlei die Voranmeldung in DATEV erstellt, berechnet DATEV die Steuer aus den Buchungen. Haben prüft, ob die Beträge je Konto auf den Cent stimmen."}
        </p>
      </div>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" checked={belege} onChange={(e) => setBelege(e.target.checked)} aria-describedby={`${hint}-belege`} />
          Mit Belegbildern
        </label>
        <span id={`${hint}-belege`} className="field-hint">
          Dazu ein ZIP mit den Originaldateien für DATEV Belegtransfer. Der Stapel verweist auf jedes Bild: erst die Belege hochladen, dann den Stapel einlesen.
        </span>
      </div>
      <DatevOffenHinweis offenes={offenes} />
      {!saved ? (
        <span className="small muted">Zum Herunterladen erst speichern.</span>
      ) : steuer === "getrennt" ? (
        download()
      ) : (
        <SteuerVorschau key={`${year}/${period}/${versuch}`} year={year} period={period} download={download} />
      )}
      {saved && offenes?.eroeffnungswerte && <DatevEroeffnungswerte year={year} run={run} />}
      <NoticeBanner notice={notice} />
      {belege && saved && <DatevBelegpaket year={year} zeitraumKey={zeitraumKey} modus="stapel" />}
      <DatevExportStand year={year} period={period} exporte={exporte} />
      {saved && (
        <DatevNachbuchungen
          key={`${year}/${zeitraumKey}`}
          year={year}
          offenes={offenes}
          steuerschluessel={steuer === "schluessel"}
          belege={belege}
          onExport={() => setExporte((n) => n + 1)}
        />
      )}
    </>
  );
}

/** Ein Wechsel des Zeitraums entfernt die bisherige Liste samt Download, auch wenn ihre Antwort erst danach kommt. */
function SteuerVorschau({ year, period, download }: { year: number; period: string; download: (stand: string) => React.ReactNode }) {
  const router = useRouter();
  const laden = useServerFn(getDatevSteuerVorschau);
  const [antwort, setAntwort] = useState<Vorschau | string | null>(null);
  useEffect(() => {
    laden({ data: { year, period } }).then(setAntwort, (error) => setAntwort(errorMessage(error)));
  }, [laden, year, period]);
  if (typeof antwort === "string") return <NoticeBanner notice={{ tone: "danger", text: antwort }} />;
  const anzahl = antwort?.buchungen.length;
  return (
    <>
      <p role="status" className="small" style={{ margin: 0 }}>
        {anzahl === undefined
          ? "Buchungen werden geprüft …"
          : anzahl === 0
            ? "Keine getrennten Steuerzeilen."
            : `${anzahl === 1 ? "Eine Buchung bleibt" : `${anzahl} Buchungen bleiben`} getrennt. Bitte gib diese Liste zur Prüfung an die Kanzlei weiter.`}
      </p>
      {antwort && anzahl !== 0 && (
        <div>
          <TrimmedList
            title="Getrennte Buchungen"
            noun="Buchungen"
            items={antwort.buchungen}
            renderItem={(b) => (
              <div key={b.id} className="history-row" style={{ overflowWrap: "anywhere" }}>
                <NewTabLink href={router.buildLocation(buchungZiel(b.id, b.date)).href}>
                  {formatDate(b.date)} · {b.description}
                  {b.voucher && !b.description.includes(b.voucher) ? ` · ${b.voucher}` : ""}
                </NewTabLink>
              </div>
            )}
          />
        </div>
      )}
      {antwort && download(antwort.stand)}
    </>
  );
}

/** Ganzes Jahr, Quartal oder Monat; Monate in der Reihenfolge des Wirtschaftsjahres (#2881) */
export function ZeitraumFeld({ year, value, onChange }: { year: number; value: string; onChange: (key: string) => void }) {
  const { wirtschaftsjahrBeginn } = useRouteContext({ from: "/_app" });
  return (
    <Field label="Zeitraum" style={{ minWidth: 160 }}>
      {(control) => (
        <select {...control} value={value} onChange={(e) => onChange(e.target.value)}>
          <option value="">Ganzes Jahr</option>
          <optgroup label="Quartal">
            {QUARTALE.map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </optgroup>
          <optgroup label="Monat">
            {monateImJahr(year, wirtschaftsjahrBeginn).map((monat) => {
              const key = String(monat.index + 1).padStart(2, "0");
              return (
                <option key={key} value={key}>
                  {monat.name}
                </option>
              );
            })}
          </optgroup>
        </select>
      )}
    </Field>
  );
}
