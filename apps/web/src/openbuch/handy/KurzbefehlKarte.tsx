import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";

/** Anleitung für den Kurzbefehl, der Belege aus dem Teilen-Menü des iPhones an die REST-API schickt; Tokens legt nur der Inhaber an */
export function KurzbefehlKarte() {
  const [adresse, setAdresse] = useState("");
  const [kopiert, setKopiert] = useState(false);
  useEffect(() => setAdresse(new URL("/api/v1/belege", window.location.origin).href), []);
  return (
    <section className="card" aria-labelledby="kurzbefehl-heading">
      <h2 id="kurzbefehl-heading">Vom iPhone teilen</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Auf Android steht OpenBuch nach dem Installieren von selbst im Teilen-Menü. Auf iPhone und iPad übernimmt das ein Kurzbefehl, den du einmal anlegst:
      </p>
      <ol className="small" style={{ margin: 0, paddingLeft: 20, maxWidth: 760, display: "grid", gap: 8 }}>
        <li>
          Leg unter{" "}
          <Link to="/einstellungen" search={{ bereich: "ki" }}>
            Einstellungen › KI-Assistenten und API
          </Link>{" "}
          ein API-Token an, bei Belege nur mit „Hochladen“, und kopiere es.
        </li>
        <li>Öffne die App „Kurzbefehle“, tippe auf das Plus und in den Einstellungen des Kurzbefehls auf „Im Share-Sheet anzeigen“.</li>
        <li>Füg die Aktion „Inhalte von URL abrufen“ hinzu, mit dieser Adresse:</li>
      </ol>
      <div className="kurzbefehl-adresse">
        <Field label="Adresse für den Kurzbefehl">
          {(control) => <input {...control} readOnly className="mono" value={adresse} onFocus={(event) => event.currentTarget.select()} />}
        </Field>
        <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(adresse).then(() => setKopiert(true))}>
          {kopiert ? "Kopiert" : "Kopieren"}
        </button>
      </div>
      <ol className="small" start={4} style={{ margin: 0, paddingLeft: 20, maxWidth: 760, display: "grid", gap: 8 }}>
        <li>
          Stell dort die Methode POST ein, dazu den Header <code>Authorization</code> mit <code>Bearer</code>, einem Leerzeichen und deinem Token.
        </li>
        <li>
          Wähl als Anfragetext „Formular“ und füg ein Feld vom Typ Datei hinzu: Name <code>datei</code>, Inhalt „Kurzbefehleingabe“.
        </li>
      </ol>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Danach reicht in Mail, Dateien oder Fotos: Teilen, dann dein Kurzbefehl. Derselbe Beleg kommt auch zweimal geteilt nur einmal an.
      </p>
    </section>
  );
}
