import { useState } from "react";
import { Accordion } from "../../components/Accordion.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { LohnBereiche } from "../../components/lohn/LohnBereiche.tsx";
import { RechtLink } from "../rechte/use-recht.tsx";

/** Lohn ohne Mitarbeiter: die eine Frage, die vor allem anderen steht, mit dem Weg für beide Antworten */
export function LohnStart({ gesellschaft }: { gesellschaft: boolean }) {
  return (
    <section className="card stack" aria-labelledby="lohn-start">
      <h2 id="lohn-start" style={{ margin: 0 }}>
        Wer rechnet den Lohn ab?
      </h2>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))", gap: "24px 32px" }}>
        <div className="stack" style={{ gap: 12 }}>
          <h3 style={{ margin: 0 }}>Du selbst</h3>
          <p className="muted" style={{ margin: 0 }}>
            OpenBuch rechnet Lohnsteuer und Sozialversicherung für Minijobs und Angestellte
            {gesellschaft && " und den Lohn von Gesellschafter-Geschäftsführern"}, bucht den Lohn und schreibt die Abrechnungen. Meldungen an die Krankenkasse
            gibst du im SV-Meldeportal ab.
          </p>
          <div className="actions" style={{ marginTop: "auto" }}>
            <RechtLink to="/lohn/mitarbeiter/neu" className="btn btn-primary">
              Mitarbeiter anlegen
            </RechtLink>
            <RechtLink to="/lohn/umstieg" className="btn">
              Aus anderem Programm
            </RechtLink>
          </div>
        </div>
        <div className="stack" style={{ gap: 12 }}>
          <h3 style={{ margin: 0 }}>Dein Lohnbüro oder deine Steuerberatung</h3>
          <p className="muted" style={{ margin: 0 }}>
            Dann brauchst du hier keine Mitarbeiter: Buche einmal im Monat die Summen aus der Abrechnung, die du bekommst.
          </p>
          <div className="actions" style={{ marginTop: "auto" }}>
            <RechtLink to="/lohn/buchungen" className="btn">
              Lohnbuchungen
            </RechtLink>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Die übrigen Seiten zum Lohn als eine Zeile, damit der Monat gleich unter dem Kopf beginnt */
export function LohnSeiten({ jahr, monat }: { jahr: number; monat: number }) {
  const [offen, setOffen] = useState(false);
  return (
    <Accordion>
      <EinklappAbschnitt
        id="lohn-seiten"
        ebene={2}
        titel="Alle Seiten zum Lohn"
        kurz="ELStAM, Anmeldung, Abwesenheiten, Lohnarten und mehr"
        offen={offen}
        onOffen={setOffen}
      >
        <LohnBereiche jahr={jahr} monat={monat} />
      </EinklappAbschnitt>
    </Accordion>
  );
}
