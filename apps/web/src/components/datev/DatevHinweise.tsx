import { parsePeriodKey, periodLabel } from "@haben/core";
import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type MouseEvent, type ReactNode, useEffect, useState } from "react";
import { datevZeitraumZuArt } from "../../lib/datev-zeitraum.ts";
import { downloadFrom, EXPORT_HEADER } from "../../lib/download.ts";
import { useAction } from "../../lib/use-action.ts";
import { getDatevSteuerVorschau } from "../../server/functions/datev-export.ts";
import { getDatevOffenes, getDatevPaketPlan } from "../../server/functions/datev-paket.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { teilAdresse } from "./DatevBelegpaket.tsx";

type Offenes = Awaited<ReturnType<typeof getDatevOffenes>>;

/** Offene Punkte und Nachbuchungen zum Zeitraum; ohne Antwort bleibt der Platz leer, der Download geht trotzdem */
export function useDatevOffenes(year: number, zeitraumKey: string, exporte: number): Offenes | null {
  const laden = useServerFn(getDatevOffenes);
  const [antwort, setAntwort] = useState<Offenes | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `exporte` lädt nach einem Download neu
  useEffect(() => {
    // let: die Antwort zu einem überholten Zeitraum zählt nicht
    let aktuell = true;
    laden({ data: { year, period: datevZeitraumZuArt(zeitraumKey) ?? "jahr" } }).then(
      (offenes) => aktuell && setAntwort(offenes),
      () => aktuell && setAntwort(null),
    );
    return () => {
      aktuell = false;
    };
  }, [laden, year, zeitraumKey, exporte]);
  return antwort;
}

const zahl = (n: number, eine: string, mehrere: string) => `${n.toLocaleString("de-DE")} ${n === 1 ? eine : mehrere}`;

/** Was im Zeitraum noch fehlt, vor dem Knopf zum Herunterladen */
export function DatevOffenHinweis({ offenes }: { offenes: Offenes | null }) {
  if (!offenes) return null;
  const { buchungen, umsaetze, belege, rechnungsentwuerfe } = offenes;
  const punkte: { key: string; inhalt: ReactNode }[] = [
    ...(umsaetze > 0
      ? [
          {
            key: "bank",
            inhalt: (
              <Link to="/bank" search={{ konto: "alle" }}>
                {zahl(umsaetze, "Bankumsatz ohne Zuordnung", "Bankumsätze ohne Zuordnung")}
              </Link>
            ),
          },
        ]
      : []),
    ...(belege > 0
      ? [
          {
            key: "belege",
            inhalt: (
              <Link to="/belege" search={{ status: "pruefen" }}>
                {zahl(belege, "Beleg noch nicht gebucht", "Belege noch nicht gebucht")}
              </Link>
            ),
          },
        ]
      : []),
    ...(rechnungsentwuerfe > 0
      ? [
          {
            key: "entwuerfe",
            inhalt: (
              <Link to="/rechnungen" search={{ status: "entwurf" }}>
                {zahl(rechnungsentwuerfe, "Rechnungsentwurf", "Rechnungsentwürfe")}
              </Link>
            ),
          },
        ]
      : []),
  ];
  if (buchungen > 0 && punkte.length === 0) return null;
  return (
    <div className="banner banner-info" role="status">
      <span>
        {buchungen === 0 && "Im gewählten Zeitraum gibt es keine Buchungen, der Stapel wäre leer. "}
        {punkte.length > 0 && (
          <>
            Noch offen und deshalb nicht im Stapel:{" "}
            {punkte.map(({ key, inhalt }, i) => (
              <span key={key}>
                {i > 0 && (i === punkte.length - 1 ? " und " : ", ")}
                {inhalt}
              </span>
            ))}
            .
          </>
        )}
      </span>
    </div>
  );
}

/** Je Monat eine Datei nur mit dem, was nach dem letzten Export dazukam */
export function DatevNachbuchungen({
  year,
  offenes,
  steuerschluessel,
  belege,
  onExport,
}: {
  year: number;
  offenes: Offenes | null;
  steuerschluessel: boolean;
  belege: boolean;
  onExport: () => void;
}) {
  const vorschau = useServerFn(getDatevSteuerVorschau);
  const paketPlan = useServerFn(getDatevPaketPlan);
  const { busy, notice, setNotice, run } = useAction();
  if (!offenes || offenes.nachgebucht.length === 0) return <NoticeBanner notice={notice} />;

  // Die Bilder zuerst: Nach dem Stapel gelten seine Buchungen als exportiert und stünden nicht mehr zur Auswahl
  async function ladeBelege(monat: string) {
    const auswahl = { year, zeitraumKey: monat.slice(5), modus: "stapel", nachbuchungen: true } as const;
    const { teile, stand } = await paketPlan({ data: { year, period: datevZeitraumZuArt(auswahl.zeitraumKey)!, modus: "stapel", nachbuchungen: true } });
    for (const [i, teil] of teile.entries()) {
      await downloadFrom(teilAdresse(auswahl, stand, teil), `Belege_${monat}_Nachbuchungen${teile.length > 1 ? `_Teil-${i + 1}` : ""}.zip`);
    }
  }

  function laden(event: MouseEvent<HTMLAnchorElement>, monat: string) {
    event.preventDefault();
    if (busy) return;
    void run(async () => {
      const zeitraum = monat.slice(5);
      if (belege) await ladeBelege(monat);
      const stand = steuerschluessel ? await vorschau({ data: { year, period: datevZeitraumZuArt(zeitraum)!, nachbuchungen: true } }) : null;
      const query = new URLSearchParams({ ...abfrage(zeitraum, belege), ...(stand ? { steuerStand: stand.stand } : {}) });
      const hinweis = await downloadFrom(`/api/datev/${year}?${query}`, `EXTF_Buchungsstapel_${monat}-Nachbuchungen.csv`, { [EXPORT_HEADER]: "1" });
      const getrennt = stand?.buchungen.length ?? 0;
      const text = [hinweis, getrennt > 0 && `${zahl(getrennt, "Buchung bleibt", "Buchungen bleiben")} ohne Steuerschlüssel getrennt.`]
        .filter(Boolean)
        .join("\n");
      if (text) setNotice({ tone: "info", text });
      onExport();
    });
  }

  return (
    <div className="field-group">
      <span className="field-label">Nur die Nachbuchungen</span>
      <div className="actions">
        {offenes.nachgebucht.map(({ monat, buchungen }) => (
          <a
            key={monat}
            className="btn btn-sm"
            href={`/api/datev/${year}?${new URLSearchParams(abfrage(monat.slice(5), belege))}`}
            onClick={(event) => laden(event, monat)}
          >
            {periodLabel(parsePeriodKey(monat)!)} ({buchungen})
          </a>
        ))}
      </div>
      <p className="field-hint" style={{ margin: 0 }}>
        Was nach dem letzten Export dazukam, je Monat als eigener Stapel. Die Kanzlei muss die anderen Buchungen dann nicht noch einmal einlesen.
      </p>
      <NoticeBanner notice={notice} />
    </div>
  );
}

const abfrage = (zeitraum: string, belege: boolean): Record<string, string> => ({ zeitraum, nachbuchungen: "1", ...(belege ? { belege: "1" } : {}) });
