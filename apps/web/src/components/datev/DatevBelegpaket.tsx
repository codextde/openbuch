import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { datevZeitraumZuArt } from "../../lib/datev-zeitraum.ts";
import { errorMessage } from "../../lib/format.ts";
import { getDatevPaketPlan } from "../../server/functions/datev-paket.ts";
import { KanzleiversandHinweis } from "../../openbuch/kanzleiversand/KanzleiversandHinweis.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { TrimmedList } from "../TrimmedList.tsx";

type Plan = Awaited<ReturnType<typeof getDatevPaketPlan>>;

interface Auswahl {
  year: number;
  /** „03“, „Q1“ oder leer für das ganze Jahr */
  zeitraumKey: string;
  modus: "stapel" | "vorschlag";
  nachbuchungen?: boolean;
}

/** Mindestens „1 MB“: Ein kleines Paket soll nicht nach „0 MB“ aussehen */
export const mbText = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024 / 1024)).toLocaleString("de-DE")} MB`;

/**
 * Mehrere Teile müssen zum selben Plan gehören. Ein einziger liefert, was beim Klick da ist: Kam seitdem ein Beleg dazu, meldete der
 * Browser sonst nur einen fehlgeschlagenen Download
 */
export function teilAdresse(
  { year, zeitraumKey, modus, nachbuchungen }: Auswahl,
  { stand, teile }: Pick<Plan, "stand" | "teile">,
  { von, bis }: Plan["teile"][number],
): string {
  const query = new URLSearchParams({
    modus,
    ...(teile.length > 1 ? { von: String(von), bis: String(bis), stand } : {}),
    ...(zeitraumKey ? { zeitraum: zeitraumKey } : {}),
    ...(nachbuchungen ? { nachbuchungen: "1" } : {}),
  });
  return `/api/datev-belege/${year}?${query}`;
}

/** Belegbilder als ZIP für DATEV Belegtransfer: wie viele Belege, je Teil ein Knopf, darunter was fehlt */
export function DatevBelegpaket(auswahl: Auswahl) {
  const { year, zeitraumKey, modus } = auswahl;
  const laden = useServerFn(getDatevPaketPlan);
  const [antwort, setAntwort] = useState<Plan | string | null>(null);
  useEffect(() => {
    // let: die Antwort zu einem überholten Zeitraum zählt nicht
    let aktuell = true;
    setAntwort(null);
    laden({ data: { year, period: datevZeitraumZuArt(zeitraumKey) ?? "jahr", modus } }).then(
      (plan) => aktuell && setAntwort(plan),
      (error) => aktuell && setAntwort(errorMessage(error)),
    );
    return () => {
      aktuell = false;
    };
  }, [laden, year, zeitraumKey, modus]);
  if (typeof antwort === "string") return <NoticeBanner notice={{ tone: "danger", text: antwort, ruhig: true }} />;
  return (
    <>
      <p role="status" className="small muted" style={{ margin: 0 }}>
        {antwort ? umfangText(antwort) : "Belege werden zusammengestellt …"}
      </p>
      {antwort && antwort.teile.length > 0 && (
        <div className="actions">
          {antwort.teile.map((teil, i) => (
            <a key={teil.von} className="btn" href={teilAdresse(auswahl, antwort, teil)} download>
              {antwort.teile.length === 1 ? `Belege herunterladen (ZIP, ${mbText(teil.bytes)})` : `Belege, Teil ${i + 1} (ZIP, ${mbText(teil.bytes)})`}
            </a>
          ))}
        </div>
      )}
      {antwort && antwort.probleme.length > 0 && (
        <div>
          <p className="small" style={{ margin: "0 0 4px" }}>
            Ohne Bild im Paket:
          </p>
          <TrimmedList
            title="Ohne Bild im Paket"
            noun="Belege"
            items={antwort.probleme}
            renderItem={(p) => (
              <div key={p.id} className="history-row small" style={{ overflowWrap: "anywhere" }}>
                <span>{p.text}</span>
              </div>
            )}
          />
        </div>
      )}
      <KanzleiversandHinweis />
    </>
  );
}

function umfangText({ belege, teile }: Plan): string {
  if (belege === 0) return "Im gewählten Zeitraum gibt es keinen Beleg mit Datei.";
  const zahl = belege === 1 ? "Ein Beleg" : `${belege.toLocaleString("de-DE")} Belege`;
  return teile.length > 1 ? `${zahl} in ${teile.length} Teilen. Lade alle Teile in DATEV hoch, die Reihenfolge ist egal.` : `${zahl} im Paket.`;
}
