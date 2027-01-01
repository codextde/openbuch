import type { ComponentProps, ReactNode } from "react";
import { RechtLink } from "../../openbuch/rechte/use-recht.tsx";

/** Die übrigen Seiten rund um den Lohn, nach Aufgabe geordnet */
export function LohnBereiche({ jahr, monat }: { jahr: number; monat: number }) {
  return (
    <nav className="lohn-bereiche" aria-label="Rund um den Lohn">
      <Gruppe titel="Finanzamt">
        <Seite to="/lohn/elstam">Steuermerkmale (ELStAM)</Seite>
        <Seite to="/lohn/anmeldung">Anmeldung der Lohnsteuer</Seite>
        <Seite to="/lohn/bescheinigung/$jahr" params={{ jahr: String(jahr) }}>
          Lohnsteuerbescheinigungen {jahr}
        </Seite>
        <Seite to="/lohn/pruefung">Prüfungen</Seite>
      </Gruppe>
      <Gruppe titel="Abrechnung">
        <Seite to="/lohn/journal" search={{ jahr, monat }}>
          Lohnjournal
        </Seite>
        <Seite to="/lohn/buchungen">Lohnbuchungen vom Lohnbüro</Seite>
        <Seite to="/lohn/korrekturen">Korrekturen</Seite>
        <Seite to="/lohn/jahresausgleich/$jahr" params={{ jahr: String(jahr) }}>
          Jahresausgleich {jahr}
        </Seite>
      </Gruppe>
      <Gruppe titel="Personal">
        <Seite to="/lohn/abwesenheiten">Abwesenheiten und Urlaub</Seite>
        <Seite to="/lohn/erstattungen">Erstattungen der Krankenkasse</Seite>
        <Seite to="/lohn/unfallversicherung">Unfallversicherung</Seite>
        <Seite to="/lohn/personalakte">Personalakte</Seite>
        <Seite to="/lohn/ausland">Ausland</Seite>
        <Seite to="/lohn/kurzarbeit">Kurzarbeit</Seite>
      </Gruppe>
      <Gruppe titel="Einrichtung">
        <Seite to="/lohn/einrichten">Lohn einrichten</Seite>
        <Seite to="/lohn/krankenkassen">Krankenkassen</Seite>
        <Seite to="/lohn/lohnarten">Lohnarten</Seite>
        <Seite to="/lohn/umstieg">Umstieg von einem anderen Programm</Seite>
        <Seite to="/lohn/ende">Lohn beenden oder umziehen</Seite>
      </Gruppe>
    </nav>
  );
}

function Gruppe({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <div>
      <h2 className="small muted">{titel}</h2>
      <ul>{children}</ul>
    </div>
  );
}

const Seite = ((props: ComponentProps<typeof RechtLink>) => (
  <li>
    <RechtLink {...props} />
  </li>
)) as typeof RechtLink;
