import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { errorMessage, formatDateTime } from "../../lib/format.ts";
import { previewDatev, type sendDatev } from "../../server/functions/datev-verbindung.ts";
import { mbText } from "../../components/datev/DatevBelegpaket.tsx";
import type { DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import { anzahl, nummern, UMGEBUNG } from "./begriffe.ts";

type Vorschau = Awaited<ReturnType<typeof previewDatev>>;
export type Auftrag = Parameters<typeof sendDatev>[0]["data"];
/** Was jemand senden will, bevor er es bestätigt hat */
export type Sendewunsch = { zeitraum: string; titel: string } & ({ art: "monat" | "erneut" } | { art: "belege"; quellen: string[] });

const FRAGE = {
  monat: (titel: string) => `${titel} an DATEV senden?`,
  erneut: (titel: string) => `${titel} noch einmal ganz an DATEV senden?`,
  belege: (titel: string) => `Beleg aus ${titel} an DATEV senden?`,
};

/** Prüfung vor jedem Senden: was hinausgeht, was DATEV ablehnen würde, was die Kanzlei schon haben kann und was daraus folgt */
export function SendenDialog({
  uebersicht: { umgebung, mandant, mandantName, dienst },
  jahr,
  wunsch: { titel, ...wahl },
  onSenden,
  onClose,
}: {
  uebersicht: DatevMonate;
  jahr: number;
  wunsch: Sendewunsch;
  onSenden: (auftrag: Auftrag) => void;
  onClose: () => void;
}) {
  const pruefen = useServerFn(previewDatev);
  const [antwort, setAntwort] = useState<Vorschau | string | null>(null);
  const [auftrag] = useState({ umgebung, jahr, ...wahl });
  useEffect(() => {
    pruefen({ data: auftrag }).then(setAntwort, (error: unknown) => setAntwort(errorMessage(error)));
  }, [pruefen, auftrag]);
  const vorschau = typeof antwort === "string" ? null : antwort;
  const sperren = vorschau?.befunde.filter((b) => b.schwere === "sperre") ?? [];
  const frueheres = vorschau?.frueheres ?? [];
  const fragt = frueheres.length > 0 && sperren.length === 0;
  return (
    <ConfirmDialog
      open
      title={FRAGE[wahl.art](titel)}
      confirmLabel="An DATEV senden"
      gesperrt={!vorschau || sperren.length > 0 || vorschau.buchungen + vorschau.belege === 0}
      danger={fragt}
      {...(fragt ? { acknowledge: "Ich habe beide Folgen gelesen: Die Kanzlei hat davon nichts oder nichts mehr" } : {})}
      facts={[
        { label: "Mandant", value: `${mandantName} (${nummern(mandant)})`, strong: true },
        ...(umgebung === "sandbox" ? [{ label: "Umgebung", value: UMGEBUNG.sandbox }] : []),
        ...(vorschau && dienst === "buchungen" && wahl.art !== "belege" ? [{ label: "Buchungen", value: vorschau.buchungen.toLocaleString("de-DE") }] : []),
        ...(vorschau
          ? [{ label: "Belege", value: vorschau.belege > 0 ? `${anzahl(vorschau.belege, "Datei", "Dateien")}, ${mbText(vorschau.bytes)}` : "keine" }]
          : []),
      ]}
      onConfirm={() => onSenden({ ...auftrag, bestaetigt: fragt })}
      onClose={onClose}
    >
      {typeof antwort === "string" && <NoticeBanner notice={{ tone: "danger", text: antwort, ruhig: true }} />}
      {antwort === null && <p role="status">Passt alles zu DATEV? OpenBuch prüft es gerade …</p>}
      {sperren.map((b) => (
        <div key={b.text} className="banner banner-danger" role="alert">
          {b.text}
        </div>
      ))}
      {wahl.art === "erneut" && (
        <p>Alle Buchungen des Monats gehen als neuer Stapel hinaus. Die früheren Übertragungen gelten dann als ersetzt, auch wenn DATEV den neuen ablehnt.</p>
      )}
      {fragt && <SchonHinaus frueheres={frueheres} />}
      {vorschau && sperren.length === 0 && <Hinweise vorschau={vorschau} />}
    </ConfirmDialog>
  );
}

/** Was von diesem Monat schon hinausging oder hinausgegangen sein kann, und beide Folgen */
function SchonHinaus({ frueheres }: { frueheres: Vorschau["frueheres"] }) {
  return (
    <>
      <p>Von diesem Monat kann die Kanzlei schon etwas haben:</p>
      <ul className="small" style={{ margin: 0, paddingInlineStart: 20 }}>
        {frueheres.map(({ am, text }) => (
          <li key={`${new Date(am).toISOString()} ${text}`}>
            {formatDateTime(am)}: {text}
          </li>
        ))}
      </ul>
      <div className="banner banner-warn" role="note">
        Hat sie etwas von dem, was jetzt hinausgeht, steht es danach doppelt bei ihr. Fehlt es ihr und du sendest es nicht, fehlt es in ihrer Buchführung. Frag
        sie im Zweifel. Was sie schon hat, vermerkst du im Monat mit „Schon anders übergeben“.
      </div>
    </>
  );
}

function Hinweise({ vorschau: { befunde, offenes, mailversand, getrennt } }: { vorschau: Vorschau }) {
  const offen = [
    offenes.umsaetze > 0 && anzahl(offenes.umsaetze, "Umsatz ohne Zuordnung", "Umsätze ohne Zuordnung"),
    offenes.belege > 0 && anzahl(offenes.belege, "Beleg nicht gebucht", "Belege nicht gebucht"),
    offenes.rechnungsentwuerfe > 0 && anzahl(offenes.rechnungsentwuerfe, "Rechnungsentwurf", "Rechnungsentwürfe"),
  ].filter((text) => text !== false);
  const hinweise = [
    ...befunde.map((b) => b.text),
    offen.length > 0 && `Im Monat ist noch offen: ${offen.join(", ")}. Was du später buchst, schickst du mit „Senden“ hinterher.`,
    getrennt > 0 && `${anzahl(getrennt, "Buchung geht", "Buchungen gehen")} ohne Steuerschlüssel mit getrennter Steuerzeile.`,
    mailversand && "Belege gehen auch per E-Mail an die Kanzlei. Schalte das ab, sonst bekommt sie jeden zweimal.",
  ].filter((text) => typeof text === "string");
  return (
    <>
      {hinweise.length > 0 && (
        <ul className="small" style={{ margin: 0, paddingInlineStart: 20 }}>
          {hinweise.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
      )}
      <p className="small muted">In DATEV lässt sich ein Stapel von hier aus nicht zurückholen.</p>
    </>
  );
}
