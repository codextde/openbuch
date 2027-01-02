import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { errorMessage, formatDateTime } from "../../lib/format.ts";
import { previewDatev, type sendDatev } from "../../server/functions/datev-verbindung.ts";
import { mbText } from "../../components/datev/DatevBelegpaket.tsx";
import type { DatevMonate } from "../../server/modules/kanzleiversand/index.ts";
import { anzahl, nummern, UMGEBUNG } from "./begriffe.ts";

type Vorschau = Awaited<ReturnType<typeof previewDatev>>;
type Dateiwahl = "vermerken" | "mitsenden";
export type Auftrag = Parameters<typeof sendDatev>[0]["data"];

const DATEIWAHL = [
  { value: "vermerken", label: "Nur senden, was seitdem dazukam" },
  { value: "mitsenden", label: "Alles senden" },
] as const;

/** Prüfung vor dem Senden: was hinausgeht, was DATEV ablehnen würde und was im Monat noch offen ist */
export function SendenDialog({
  uebersicht: { umgebung, mandant, mandantName, dienst },
  jahr,
  monat,
  onSenden,
  onClose,
}: {
  uebersicht: DatevMonate;
  jahr: number;
  monat: { zeitraum: string; titel: string };
  onSenden: (auftrag: Auftrag) => void;
  onClose: () => void;
}) {
  const pruefen = useServerFn(previewDatev);
  const [antwort, setAntwort] = useState<Vorschau | string | null>(null);
  const [datei, setDatei] = useState<Dateiwahl | null>(null);
  const { zeitraum } = monat;
  useEffect(() => {
    pruefen({ data: { umgebung, jahr, zeitraum } }).then(setAntwort, (error: unknown) => setAntwort(errorMessage(error)));
  }, [pruefen, umgebung, jahr, zeitraum]);
  const vorschau = typeof antwort === "string" ? null : antwort;
  const sperren = vorschau?.befunde.filter((b) => b.schwere === "sperre") ?? [];
  const rueckfrage = vorschau?.rueckfrage ?? null;
  const gesperrt = !vorschau || sperren.length > 0 || (vorschau.datei !== null && datei === null);
  return (
    <ConfirmDialog
      open
      title={`${monat.titel} an DATEV senden?`}
      confirmLabel="An DATEV senden"
      gesperrt={gesperrt}
      {...(rueckfrage ? { danger: true, acknowledge: "Die Kanzlei hat in DATEV nachgesehen: Der Monat fehlt dort" } : {})}
      facts={[
        { label: "Mandant", value: `${mandantName} (${nummern(mandant)})`, strong: true },
        ...(umgebung === "sandbox" ? [{ label: "Umgebung", value: UMGEBUNG.sandbox }] : []),
        ...(vorschau && dienst === "buchungen" ? [{ label: "Buchungen", value: vorschau.buchungen.toLocaleString("de-DE") }] : []),
        ...(vorschau
          ? [{ label: "Belege", value: vorschau.belege > 0 ? `${anzahl(vorschau.belege, "Datei", "Dateien")}, ${mbText(vorschau.bytes)}` : "keine" }]
          : []),
      ]}
      onConfirm={() => onSenden({ umgebung, jahr, zeitraum, art: "monat", ...(datei ? { datei } : {}), ...(rueckfrage ? { bestaetigt: true } : {}) })}
      onClose={onClose}
    >
      {typeof antwort === "string" && <NoticeBanner notice={{ tone: "danger", text: antwort, ruhig: true }} />}
      {antwort === null && <p role="status">Passt alles zu DATEV? OpenBuch prüft es gerade …</p>}
      {sperren.map((b) => (
        <div key={b.text} className="banner banner-danger" role="alert">
          {b.text}
        </div>
      ))}
      {rueckfrage && (
        <div className="banner banner-warn" role="note">
          {rueckfrage.grund === "backup"
            ? `OpenBuch wurde am ${formatDateTime(rueckfrage.am)} aus einem Backup wiederhergestellt. Was nach dem Backup hinausging, steht hier nicht.`
            : "In DATEV liegt für diesen Monat schon ein Stapel von OpenBuch, der hier nicht als angekommen steht."}{" "}
          Hat die Kanzlei den Monat und du sendest ihn, stehen alle Buchungen doppelt. Dann vermerk ihn im Monat mit „Schon anders übergeben“. Hat sie ihn nicht
          und du sendest nicht, fehlen sie ihr.
        </div>
      )}
      {vorschau?.datei && (
        <>
          <div className="banner banner-warn" role="note">
            {anzahl(vorschau.datei.buchungen, "Buchung steht", "Buchungen stehen")} schon in einem Stapel vom {formatDateTime(vorschau.datei.am)}
            {vorschau.datei.person ? ` (${vorschau.datei.person})` : ""}. Hat die Kanzlei ihn, kämen diese Buchungen ein zweites Mal.
          </div>
          <Optionsfelder label="Was soll mitgehen?" options={DATEIWAHL} value={datei} onChange={setDatei} />
        </>
      )}
      {vorschau && sperren.length === 0 && <Hinweise vorschau={vorschau} />}
    </ConfirmDialog>
  );
}

function Hinweise({ vorschau: { befunde, offenes, mailversand, getrennt, schonUebertragen, buchungen } }: { vorschau: Vorschau }) {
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
      <p className="small muted">
        {schonUebertragen && buchungen > 0 ? "Was DATEV schon hat, geht nicht noch einmal mit. " : ""}
        In DATEV lässt sich ein Stapel von hier aus nicht zurückholen.
      </p>
    </>
  );
}
