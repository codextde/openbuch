import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { Segmented } from "../../components/Segmented.tsx";

const ZIELE = [
  { value: "beleg", label: "Beleg", name: "Als Beleg" },
  { value: "kontakt", label: "Unterlage am Kontakt", name: "Als Unterlage am Kontakt" },
] as const;
type Ziel = (typeof ZIELE)[number]["value"];

const pfad = (ziel: Ziel) => (ziel === "beleg" ? "/api/v1/belege" : "/api/v1/kontakte/unterlagen");
const LISTE = { margin: 0, paddingLeft: 20, maxWidth: 760, display: "grid", gap: 8 };

function Adresse({ ziel }: { ziel: Ziel }) {
  const [adresse, setAdresse] = useState("");
  const [kopiert, setKopiert] = useState("");
  useEffect(() => setAdresse(new URL(pfad(ziel), window.location.origin).href), [ziel]);
  return (
    <div className="kurzbefehl-adresse">
      <Field label="Adresse für den Kurzbefehl">
        {(control) => <input {...control} readOnly className="mono" value={adresse} onFocus={(event) => event.currentTarget.select()} />}
      </Field>
      <button type="button" className="btn" onClick={() => void navigator.clipboard?.writeText(adresse).then(() => setKopiert(adresse))}>
        {kopiert === adresse && kopiert ? "Kopiert" : "Kopieren"}
      </button>
    </div>
  );
}

/** Anleitung für den Kurzbefehl, der Dateien aus dem Teilen-Menü des iPhones an die REST-API schickt; Tokens legt nur der Inhaber an */
export function KurzbefehlKarte() {
  const [ziel, setZiel] = useState<Ziel>("beleg");
  const kontakt = ziel === "kontakt";
  return (
    <section className="card nicht-in-der-app" aria-labelledby="kurzbefehl-heading">
      <h2 id="kurzbefehl-heading">Vom iPhone teilen</h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Auf Android steht OpenBuch nach dem Installieren von selbst im Teilen-Menü. Auf iPhone und iPad übernimmt das ein Kurzbefehl, den du einmal anlegst:
      </p>
      <FieldGroup label="Wohin sollen die Dateien?">
        <Segmented label="Wohin sollen die Dateien?" options={[...ZIELE]} value={ziel} onChange={setZiel} />
      </FieldGroup>
      <ol className="small" style={LISTE}>
        <li>
          Leg unter{" "}
          <Link to="/einstellungen" search={{ bereich: "ki" }}>
            Einstellungen › KI-Assistenten und API
          </Link>{" "}
          ein API-Token an, {kontakt ? "unter Weitere Rechte nur mit „Unterlagen an Kontakten ablegen“" : "bei Belege nur mit „Hochladen“"}, und kopiere es.
        </li>
        <li>Öffne die App „Kurzbefehle“, tippe auf das Plus und in den Einstellungen des Kurzbefehls auf „Im Share-Sheet anzeigen“.</li>
        {kontakt && <li>Füg die Aktion „Nach Eingabe fragen“ hinzu, für Text und mit der Frage „Welcher Kontakt?“.</li>}
        <li>Füg die Aktion „Inhalte von URL abrufen“ hinzu, mit dieser Adresse:</li>
      </ol>
      <Adresse ziel={ziel} />
      <ol className="small" start={kontakt ? 5 : 4} style={LISTE}>
        <li>
          Stell dort die Methode POST ein, dazu den Header <code>Authorization</code> mit <code>Bearer</code>, einem Leerzeichen und deinem Token.
        </li>
        <li>
          Wähl als Anfragetext „Formular“ und füg ein Feld vom Typ Datei hinzu: Name <code>datei</code>, Inhalt „Kurzbefehleingabe“.
        </li>
        {kontakt && (
          <li>
            Dazu ein Feld vom Typ Text: Name <code>kontakt</code>, Inhalt „Nach Eingabe fragen“. Mit „Ergebnis anzeigen“ am Ende siehst du, bei wem die Datei
            liegt.
          </li>
        )}
      </ol>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        {kontakt
          ? "Danach reicht in Mail, Dateien oder Fotos: Teilen, dann dein Kurzbefehl, dann Name oder Kundennummer. Passt mehr als ein Kontakt, sagt es die Antwort. Willst du jedes Mal zwischen Beleg und Kontakt wählen, setz beide Wege in die Aktion „Aus Menü auswählen“."
          : "Danach reicht in Mail, Dateien oder Fotos: Teilen, dann dein Kurzbefehl. Derselbe Beleg kommt auch zweimal geteilt nur einmal an."}
      </p>
    </section>
  );
}
