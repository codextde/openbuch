import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { VorlagenListe } from "../../../components/personalakte/VorlagenListe.tsx";
import { Status } from "../../../components/Status.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { getLohnEinrichtung } from "../../../server/functions/personalakte.ts";

/* Lohn › Lohn einrichten: Nummern und Zugänge vor der ersten Abrechnung, dazu die Vorlagen für neue Beschäftigte */

export const Route = createFileRoute("/_app/lohn/einrichten")({
  loader: () => getLohnEinrichtung(),
  head: () => ({ meta: [{ title: tabTitel("Lohn einrichten") }] }),
  component: EinrichtenPage,
});

/** `fertig` null: OpenBuch kann es nicht wissen */
function Schritt({ titel, fertig, children }: { titel: string; fertig: boolean | null; children: ReactNode }) {
  return (
    <li>
      <div>
        <strong>{titel}</strong>
        <p className="small muted">{children}</p>
      </div>
      {fertig !== null && <Status tone={fertig ? "ok" : "warn"}>{fertig ? "Erledigt" : "Offen"}</Status>}
    </li>
  );
}

const Einstellungen = () => (
  <Link to="/einstellungen" search={{ bereich: "lohn" }}>
    Einstellungen › Lohn
  </Link>
);

function Nummern({ stand }: { stand: Awaited<ReturnType<typeof getLohnEinrichtung>>["stand"] }) {
  return (
    <section className="card stack" aria-labelledby="nummern-heading">
      <h2 id="nummern-heading" style={{ margin: 0 }}>
        Nummern und Zugänge
      </h2>
      <ul className="lohn-verlauf">
        <Schritt titel="Betriebsnummer" fertig={stand.betriebsnummer}>
          Acht Ziffern, unter denen du bei den Krankenkassen meldest. Du beantragst sie kostenlos beim{" "}
          <NewTabLink href="https://www.arbeitsagentur.de/unternehmen/betriebsnummern-service">Betriebsnummern-Service der Bundesagentur für Arbeit</NewTabLink>
          , sobald du die erste Person einstellst, und trägst sie unter <Einstellungen /> ein.
        </Schritt>
        <Schritt titel="Steuernummer für die Lohnsteuer" fertig={stand.steuernummer}>
          Meist die Steuernummer der Firma. Sag deinem Finanzamt, dass du jetzt Lohnsteuer anmeldest; eine eigene Nummer für die Betriebsstätte steht dann unter{" "}
          <Einstellungen />.
        </Schritt>
        <Schritt titel="ELSTER-Zertifikat" fertig={stand.zertifikat}>
          Für die Lohnsteuer-Anmeldung und die Steuermerkmale (ELStAM). Mit dem Organisationszertifikat aus{" "}
          <NewTabLink href="https://www.elster.de">Mein ELSTER</NewTabLink> kommst du auch ins SV-Meldeportal. Hochladen unter{" "}
          <Link to="/einstellungen" search={{ bereich: "elster" }}>
            Einstellungen › ELSTER
          </Link>
          .
        </Schritt>
        <Schritt titel="Arbeitgebersignal beim Finanzamt" fertig={stand.merkmale ? true : null}>
          Das Finanzamt muss zu deiner Steuernummer speichern, dass du Arbeitgeber bist. Sonst weist es zurück, wenn du Beschäftigte zu{" "}
          <Link to="/lohn/elstam">ELStAM</Link> anmeldest. Schick ihm das{" "}
          <a href="/api/lohn/vorlage/arbeitgebersignal" download>
            Schreiben mit deiner Steuernummer
          </a>
          . Lohnsteuer-Anmeldung und Lohnsteuerbescheinigung gehen auch ohne.
        </Schritt>
        <Schritt titel="Berufsgenossenschaft" fertig={stand.unfallversicherung}>
          Die Unfallversicherung ist Pflicht, die Firma meldet sich in der ersten Woche an (§ 192 SGB VII). Welche zuständig ist, findest du bei der{" "}
          <NewTabLink href="https://www.dguv.de/de/versicherung/zustaendigkeit/index.jsp">DGUV</NewTabLink>. Unternehmensnummer (15 Ziffern) und Betriebsnummer
          stehen im Bescheid und gehören in die <Einstellungen />, die Gefahrtarifstellen unter <Link to="/lohn/unfallversicherung">Unfallversicherung</Link>.
        </Schritt>
        <Schritt titel="Wirtschaftszweig" fertig={stand.branche}>
          Am Bau, in der Gastronomie und einigen anderen Branchen meldest du neue Beschäftigte vor der ersten Arbeitsstunde. OpenBuch erinnert daran, wenn der
          Wirtschaftszweig unter <Einstellungen /> steht.
        </Schritt>
        <Schritt titel="SV-Meldeportal" fertig={stand.portal ? true : null}>
          Meldungen zur Sozialversicherung und Beitragsnachweise gibst du im <NewTabLink href="https://www.sv-meldeportal.de">SV-Meldeportal</NewTabLink> ab.
          OpenBuch bereitet jeden Wert unter <Link to="/sv-meldeportal">SV-Meldungen</Link> vor.
        </Schritt>
        <Schritt titel="Krankenkassen" fertig={stand.kassen}>
          Zusatzbeitrag und Umlagesätze je Kasse, bei Minijobs die Minijob-Zentrale. Anlegen unter <Link to="/lohn/krankenkassen">Krankenkassen</Link>.
        </Schritt>
        <Schritt titel="Beschäftigte" fertig={stand.personen > 0}>
          Lass zuerst den Personalfragebogen ausfüllen, dann <Link to="/lohn/mitarbeiter/neu">leg die Person an</Link>. Unterlagen kommen in die{" "}
          <Link to="/lohn/personalakte">Personalakte</Link>.
        </Schritt>
      </ul>
    </section>
  );
}

function EinrichtenPage() {
  const { stand, vorlagen } = Route.useLoaderData();
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/lohn">Lohn</Link> › Einrichten
          </div>
          <h1>Lohn einrichten</h1>
        </div>
      </div>
      <div className="stack">
        <Nummern stand={stand} />
        <VorlagenListe vorlagen={vorlagen} />
      </div>
    </>
  );
}
