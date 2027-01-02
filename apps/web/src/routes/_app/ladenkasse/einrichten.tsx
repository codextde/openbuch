import { createFileRoute, Link } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { NewTabLink } from "../../../components/NewTabLink.tsx";
import { tabTitel } from "../../../lib/tab-titel.ts";
import { hilfeAdresse } from "../../../openbuch/hilfe/ziele.ts";
import { KasseFormular } from "../../../openbuch/ladenkasse/KasseFormular.tsx";
import { Kassenliste, Tseliste } from "../../../openbuch/ladenkasse/Kassenverwaltung.tsx";
import { Tasten } from "../../../openbuch/ladenkasse/Tasten.tsx";
import { type Einrichtung, Geheimzahlen, TseFortsetzen } from "../../../openbuch/ladenkasse/TseEinrichten.tsx";
import { TseWahl } from "../../../openbuch/ladenkasse/TseWahl.tsx";
import { getKassenEinrichtung } from "../../../server/functions/ladenkasse-einrichten.ts";
import styles from "../../../styles/ladenkasse.css?url";

/** Ladenkasse einrichten: TSE verbinden, Nummern notieren, Kasse anlegen; danach verwalten */
export const Route = createFileRoute("/_app/ladenkasse/einrichten")({
  loader: () => getKassenEinrichtung(),
  head: () => ({ meta: [{ title: tabTitel("Ladenkasse einrichten") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: EinrichtenSeite,
});

function EinrichtenSeite() {
  const daten = Route.useLoaderData();
  const schritt = offenerSchritt(daten);
  return (
    <>
      <div className="page-head">
        <div>
          <div className="eyebrow">
            <Link to="/ladenkasse">Ladenkasse</Link>
          </div>
          <h1>Ladenkasse einrichten</h1>
        </div>
      </div>
      {daten.problem && (
        <p className="banner banner-danger" role="alert">
          <span>
            {daten.problem} <Link to="/einstellungen">Zu den Einstellungen</Link>
          </span>
        </p>
      )}
      {schritt && !daten.problem && <Schritt {...schritt} />}
      {daten.kassen.length > 0 && (
        <>
          <Kassenliste kassen={daten.kassen} tsen={daten.tsen} />
          <Tseliste tsen={daten.tsen.filter((t) => t.stand === "bereit")} />
          <Tasten artikel={daten.artikel} ohneNullsteuer={daten.ohneNullsteuer} />
          <Digital an={daten.belegLinks} />
        </>
      )}
      <Hinweise schmal={daten.kassen.length === 0} />
    </>
  );
}

const SCHRITTE = ["TSE verbinden", "Nummern notieren", "Kasse anlegen"] as const;
interface Schrittangaben {
  nummer: 1 | 2 | 3;
  children: ReactNode;
}

/** Was als Nächstes zu tun ist; null, wenn eine Kasse steht und keine TSE auf etwas wartet */
function offenerSchritt({ tsen, kassen }: Einrichtung): Schrittangaben | null {
  const begonnen = tsen.find((t) => t.stand === "angelegt");
  if (begonnen) return { nummer: 1, children: <TseFortsetzen tse={begonnen} /> };
  const mitNummern = tsen.find((t) => t.geheim);
  if (mitNummern?.geheim) return { nummer: 2, children: <Geheimzahlen tse={mitNummern} geheim={mitNummern.geheim} /> };
  const bereit = tsen.filter((t) => t.stand === "bereit");
  if (bereit.length === 0) return { nummer: 1, children: <TseWahl /> };
  return kassen.length === 0 ? { nummer: 3, children: <KasseFormular tsen={bereit} /> } : null;
}

function Schritt({ nummer, children }: Schrittangaben) {
  return (
    <>
      <ol className="lk-schritte" aria-label="Schritte">
        {SCHRITTE.map((titel, i) => (
          <li key={titel} data-erledigt={i < nummer || undefined} aria-current={i + 1 === nummer ? "step" : undefined}>
            {i + 1} · {titel}
          </li>
        ))}
      </ol>
      <section className="card stack lk-schritt" aria-labelledby="lk-schritt">
        <div>
          <div className="small muted">
            Schritt {nummer} von {SCHRITTE.length}
          </div>
          <h2 id="lk-schritt" style={{ margin: 0 }}>
            {SCHRITTE[nummer - 1]}
          </h2>
        </div>
        {children}
      </section>
    </>
  );
}

function Digital({ an }: { an: boolean }) {
  return (
    <section className="card stack" aria-labelledby="lk-digital">
      <h2 id="lk-digital" style={{ margin: 0 }}>
        Belege ausgeben
      </h2>
      <p style={{ margin: 0 }}>
        Gedruckt wird über den Druckdialog des Browsers, am besten auf einem Bondrucker mit 80 mm breitem Papier, den du im Betriebssystem einrichtest.{" "}
        {an
          ? "Statt Papier kann der Kunde den Beleg mit einem QR-Code auf sein Telefon holen."
          : "Mit eingeschaltetem Kundenportal kann der Kunde den Beleg statt auf Papier mit einem QR-Code auf sein Telefon holen."}
      </p>
      {!an && (
        <div className="actions">
          <Link to="/einstellungen/kundenportal" className="btn">
            Kundenportal einschalten
          </Link>
        </div>
      )}
    </section>
  );
}

/** Was OpenBuch ist und was nicht: Zertifiziert ist die TSE, verantwortlich bleibt, wer die Kasse betreibt */
function Hinweise({ schmal }: { schmal: boolean }) {
  return (
    <section className={schmal ? "card stack lk-schritt" : "card stack"} aria-labelledby="lk-hinweise">
      <h2 id="lk-hinweise" style={{ margin: 0 }}>
        Gut zu wissen
      </h2>
      <ul style={{ margin: 0, paddingLeft: 20 }}>
        <li>Zertifiziert ist die TSE deines Anbieters. OpenBuch selbst hat kein Zertifikat, für eine Kasse ist auch keins vorgesehen.</li>
        <li>
          Die Ladenkasse ist Beta. Mit der Testumgebung von fiskaly lief sie, mit einem echten Vertrag und mit einer TSE im Drucker noch nicht. Fang mit einer
          Testkasse an.
        </li>
        <li>Ohne TSE verkauft diese Kasse nichts. Fällt sie aus, darfst du weiterverkaufen, musst den Ausfall aber sofort beheben.</li>
        <li>Die Kasse braucht eine Verbindung zu deinem OpenBuch. Ohne sie kannst du hier nicht kassieren.</li>
      </ul>
      <p style={{ margin: 0 }}>
        <NewTabLink href={hilfeAdresse("ladenkasse-einrichten")}>Anleitung: Kasse einrichten</NewTabLink>
      </p>
    </section>
  );
}
