import { NewTabLink } from "../components/NewTabLink.tsx";
import { QUELLCODE } from "./Herkunft.tsx";

/** Erster Eintrag unter „So aktualisierst du“ für Installationen mit deploy/einrichten.sh. Nur der Befehl: Die App bekommt keinen Zugriff auf Docker */
export function UpdateBefehl() {
  return (
    <li>
      <NewTabLink href={`${QUELLCODE}/blob/main/docs/schnellstart.md#aktualisieren`}>Installation mit einem Befehl</NewTabLink>
      <span className="muted">
        : <code>./openbuch.sh update</code> im Ordner von OpenBuch, mit Backup davor und Rückweg, falls etwas schiefgeht
      </span>
    </li>
  );
}
