import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import type { Filter } from "./bild.ts";
import { weiterDrehen } from "./geometrie.ts";
import type { Blatt } from "./use-seiten.ts";

const FILTER: { value: Filter; label: string; name: string }[] = [
  { value: "farbe", label: "Farbe", name: "Papier weiß, Farben bleiben" },
  { value: "schwarzweiss", label: "Schwarz-Weiß", name: "Kleinste Datei, ohne Farben" },
  { value: "original", label: "Foto", name: "Wie aufgenommen" },
];

interface Props {
  seiten: Blatt[];
  start: number;
  /** Angefangen, bevor der Browser zuletzt beendet wurde */
  fortgesetzt: boolean;
  beschaeftigt: boolean;
  fehler: string | null;
  onAendern: (id: string, angaben: Partial<Pick<Blatt, "drehung" | "filter">>) => void;
  onOrdnen: (seiten: Blatt[]) => void;
  onZuschneiden: (id: string) => void;
  onKamera: () => void;
  onHochladen: () => void;
}

/** Durchsicht vor dem Hochladen: Hier sieht man, ob alles lesbar und vollständig ist */
export function Durchsicht({ seiten, start, fortgesetzt, beschaeftigt, fehler, onAendern, onOrdnen, onZuschneiden, onKamera, onHochladen }: Props) {
  const [stelle, setStelle] = useState(start);
  const aktuell = Math.min(stelle, seiten.length - 1);
  const seite = seiten[aktuell]!;

  useEffect(() => {
    document.getElementById(`scan-blatt-${seite.id}`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [seite.id]);

  function verschieben(um: -1 | 1) {
    const neu = [...seiten];
    neu.splice(aktuell, 1);
    neu.splice(aktuell + um, 0, seite);
    onOrdnen(neu);
    setStelle(aktuell + um);
  }

  return (
    <main className="scan scan-hell">
      <header className="scan-kopf">
        <button type="button" className="scan-knopf" aria-label="Zurück zur Kamera" onClick={onKamera} disabled={beschaeftigt}>
          <Icon name="chevron-left" size={22} />
        </button>
        <h1>{seiten.length === 1 ? "Eine Seite" : `Seite ${aktuell + 1} von ${seiten.length}`}</h1>
        <button
          type="button"
          className="scan-knopf scan-loeschen"
          aria-label={`Seite ${aktuell + 1} entfernen`}
          disabled={beschaeftigt}
          onClick={() => {
            const rest = seiten.filter((s) => s.id !== seite.id);
            onOrdnen(rest);
            if (rest.length === 0) onKamera();
          }}
        >
          <Icon name="trash" size={20} />
        </button>
      </header>

      <div className="scan-flaeche scan-durchsicht">
        {fortgesetzt && <p className="banner banner-info">Diesen Beleg hattest du angefangen. Mach weiter oder lade ihn hoch.</p>}
        {fehler && (
          <p className="banner banner-danger" role="alert">
            {fehler}
          </p>
        )}
        <div className="scan-blatt" aria-busy={!seite.bild}>
          {seite.bild ? <img src={seite.bild} alt={`Seite ${aktuell + 1}`} /> : <span className="muted small">Wird begradigt …</span>}
        </div>
      </div>

      <div className="scan-werkzeug">
        <Segmented label="Aussehen" options={FILTER} value={seite.filter} disabled={beschaeftigt} onChange={(filter) => onAendern(seite.id, { filter })} />
        <div className="scan-griffe">
          <button type="button" className="scan-griff" onClick={() => onZuschneiden(seite.id)} disabled={beschaeftigt}>
            <Icon name="crop" size={20} />
            Zuschneiden
          </button>
          <button type="button" className="scan-griff" onClick={() => onAendern(seite.id, { drehung: weiterDrehen(seite.drehung) })} disabled={beschaeftigt}>
            <Icon name="rotate" size={20} />
            Drehen
          </button>
          {seiten.length > 1 && (
            <>
              <button type="button" className="scan-griff" onClick={() => verschieben(-1)} disabled={beschaeftigt || aktuell === 0}>
                <Icon name="chevron-left" size={20} />
                Nach vorn
              </button>
              <button type="button" className="scan-griff" onClick={() => verschieben(1)} disabled={beschaeftigt || aktuell === seiten.length - 1}>
                <Icon name="chevron-right" size={20} />
                Nach hinten
              </button>
            </>
          )}
        </div>
        {seiten.length > 1 && (
          <ol className="scan-streifen">
            {seiten.map((s, i) => (
              <li key={s.id} id={`scan-blatt-${s.id}`}>
                <button type="button" aria-label={`Seite ${i + 1}`} aria-current={i === aktuell || undefined} onClick={() => setStelle(i)}>
                  {s.bild && <img src={s.bild} alt="" />}
                </button>
              </li>
            ))}
          </ol>
        )}
      </div>

      <footer className="scan-fuss scan-fuss-knoepfe">
        <button type="button" className="btn" onClick={onKamera} disabled={beschaeftigt}>
          <Icon name="plus" />
          Weitere Seite
        </button>
        <button type="button" className="btn btn-primary" onClick={onHochladen} disabled={beschaeftigt}>
          {beschaeftigt ? "Wird erstellt …" : "Hochladen"}
        </button>
      </footer>
    </main>
  );
}
