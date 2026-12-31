import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { Wartender } from "./ablage.ts";
import type { useVersand } from "./use-versand.ts";

const uhrzeit = new Intl.DateTimeFormat("de-DE", { hour: "2-digit", minute: "2-digit" });
const tagUndZeit = new Intl.DateTimeFormat("de-DE", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const seitenzahl = (n: number) => (n === 1 ? "1 Seite" : `${n} Seiten`);

function wann(zeit: number): string {
  const datum = new Date(zeit);
  return (datum.toDateString() === new Date().toDateString() ? uhrzeit : tagUndZeit).format(datum);
}

const groesse = (bytes: number) =>
  bytes < 1_000_000 ? `${Math.max(1, Math.round(bytes / 1000))} KB` : `${(bytes / 1_000_000).toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;

function herunterladen(name: string, datei: Uint8Array<ArrayBuffer>) {
  const adresse = URL.createObjectURL(new Blob([datei], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = adresse;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(adresse), 10_000);
}

type Versand = ReturnType<typeof useVersand>;

function ueberschrift({ wartend, angekommen, sendet, halt }: Versand): string {
  const abgelehnt = wartend.filter((w) => w.fehler).length;
  if (abgelehnt > 0) return abgelehnt === 1 ? "Ein Beleg wurde nicht angenommen" : `${abgelehnt} Belege wurden nicht angenommen`;
  if (wartend.length > 0) {
    if (sendet && !halt) return "Wird hochgeladen …";
    return wartend.length === 1 ? "Ein Beleg wartet auf Verbindung" : `${wartend.length} Belege warten auf Verbindung`;
  }
  if (angekommen.length > 0) return angekommen.length === 1 ? "Beleg hochgeladen" : `${angekommen.length} Belege hochgeladen`;
  return "Keine Scans";
}

interface Props {
  versand: Versand;
  /** Anfang der Adressen der Firma */
  pfad: string;
  /** Ob die wartenden Belege das Beenden des Browsers überstehen */
  aufbewahrt: boolean;
  schalter: ReactNode;
  /** Ohne Netz gibt es keine Belegseite, zu der ein Link führen könnte */
  ohneNetz: boolean;
  /** Niemand ist angemeldet oder die App-Sperre ist zu: nur die Zahl, keine Belege, Firmen oder Gründe */
  gesperrt: boolean;
  onKamera: () => void;
  onSchliessen: () => void;
}

/** Nach dem Hochladen: was angekommen ist, was noch wartet, und der nächste Beleg */
export function Scans({ versand, pfad, aufbewahrt, schalter, ohneNetz, gesperrt, onKamera, onSchliessen }: Props) {
  const [frage, setFrage] = useState<Wartender | null>(null);
  const { wartend, angekommen, halt, sendet, andere } = versand;
  const wartet = wartend.some((w) => !w.fehler);
  const zeilen = (gesperrt ? [] : [...wartend, ...angekommen]).sort((a, b) => b.erstellt - a.erstellt);
  return (
    <main className="scan scan-hell">
      <header className="scan-kopf">
        <button type="button" className="scan-knopf" aria-label="Scanner schließen" onClick={onSchliessen}>
          <Icon name="close" size={22} />
        </button>
        <span className="scan-titel">Scans</span>
        <span className="scan-knopf" aria-hidden="true" />
      </header>
      <div className="scan-flaeche scan-liste">
        <div role="status">
          <h1>{ueberschrift(versand)}</h1>
        </div>
        {halt === "anmelden" && wartet && (
          <div className="banner banner-warn banner-aktion">
            <span>Deine Anmeldung ist abgelaufen. Nach dem Anmelden gehen die Scans von selbst hinaus.</span>
            {/* Neuer Tab: Was nur in diesem Fenster wartet, ginge beim Verlassen verloren */}
            <a
              className="btn btn-sm"
              href={`/login?weiter=${encodeURIComponent(`${pfad}/belege/scannen`)}`}
              target={aufbewahrt ? undefined : "_blank"}
              rel="noreferrer"
            >
              Anmelden
            </a>
          </div>
        )}
        {halt === "netz" && wartet && (
          <p className="banner banner-info">
            {aufbewahrt
              ? "OpenBuch ist gerade nicht erreichbar. Die Belege liegen sicher auf diesem Gerät und gehen von selbst hinaus."
              : "OpenBuch ist gerade nicht erreichbar. Lass dieses Fenster offen, bis die Belege hochgeladen sind."}
          </p>
        )}
        {gesperrt && (wartend.length > 0 || andere.firmen.length > 0) && (
          <p className="small muted">Ansehen kannst du die Scans auf diesem Gerät erst wieder, wenn OpenBuch erreichbar ist und du angemeldet bist.</p>
        )}
        {(gesperrt ? [] : andere.firmen).map(({ firma, scans }) => (
          <p key={firma.nr} className="small muted">
            {scans === 1 ? "Ein Scan wartet hier für" : `${scans} Scans warten hier für`}{" "}
            <a href={`${firma.pfad}/belege/scannen?liste=true`}>{firma.name || "eine andere Firma"}</a>.
          </p>
        ))}
        {andere.zugaenge > 0 && (
          <p className="small muted">
            {andere.zugaenge === 1
              ? "Ein Scan eines anderen Zugangs wartet auf diesem Gerät. Er geht hinaus, sobald sich dieser Zugang anmeldet."
              : `${andere.zugaenge} Scans anderer Zugänge warten auf diesem Gerät. Sie gehen hinaus, sobald sich diese Zugänge anmelden.`}
          </p>
        )}
        {zeilen.length > 0 && (
          <ul className="card scan-zeilen">
            {zeilen.map((zeile) => (
              <li key={zeile.id}>
                <span className="scan-zeile-text">
                  <strong>{wann(zeile.erstellt)}</strong>
                  <span className="small muted">
                    {seitenzahl(zeile.seiten)} · {groesse(zeile.groesse)}
                  </span>
                  {zeile.fehler && <span className="field-error">{zeile.fehler}</span>}
                </span>
                {"beleg" in zeile && typeof zeile.beleg === "string" ? (
                  ohneNetz ? (
                    <span className="status status-ok">Hochgeladen</span>
                  ) : (
                    <a className="btn btn-sm" href={`${pfad}/belege/${zeile.beleg}`}>
                      Öffnen
                    </a>
                  )
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn-ghost btn btn-icon"
                      aria-label={`PDF vom Scan ${wann(zeile.erstellt)} sichern`}
                      onClick={async () => {
                        const datei = await versand.datei(zeile.id);
                        if (datei) herunterladen(zeile.name, datei);
                      }}
                    >
                      <Icon name="download" />
                    </button>
                    <button
                      type="button"
                      className="btn-ghost btn btn-icon btn-danger"
                      aria-label={`Scan ${wann(zeile.erstellt)} löschen`}
                      onClick={() => setFrage(zeile)}
                    >
                      <Icon name="trash" />
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        {schalter}
      </div>
      <footer className="scan-fuss scan-fuss-knoepfe">
        {wartend.length > 0 && (
          <button type="button" className="btn" onClick={() => void versand.versende(true)} disabled={sendet}>
            {sendet ? "Wird hochgeladen …" : "Jetzt hochladen"}
          </button>
        )}
        <button type="button" className="btn btn-primary" onClick={onKamera}>
          <Icon name="camera" />
          {wartend.length + angekommen.length > 0 ? "Nächster Beleg" : "Beleg scannen"}
        </button>
      </footer>
      <ConfirmDialog
        open={frage !== null}
        title="Scan löschen?"
        confirmLabel="Löschen"
        danger
        onConfirm={() => {
          if (frage) void versand.loesche(frage.id);
        }}
        onClose={() => setFrage(null)}
      >
        <p>Dieser Beleg ist noch nicht in OpenBuch. Danach gibt es ihn nur noch auf Papier.</p>
      </ConfirmDialog>
    </main>
  );
}
