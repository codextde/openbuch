import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { previewTheme, subscribeDevice } from "../../lib/theme.ts";
import { pfadAus } from "../firmen/pfad-aus.ts";
import { BEDIENUNG, merkeBedienung } from "../handy/sperre.ts";
import { ohneNetz, type OhneNetz as Eintrag } from "./einstellung.ts";
import { Scanner } from "./Scanner.tsx";
import { darfSehen, hatSperre } from "./zugang.ts";

/*
 * Einstieg der Seite ohne Netz: Der Service Worker (worker.ts) liefert sie vom Gerät, wenn der Server nicht antwortet. Sie
 * kennt nur den Scanner und was hier wartet; Daten der Firma gibt es ohne Server nicht. Für welche Firma aufgenommen wird, sagt
 * allein die Adresse. Zu sehen ist, was wartet, nur für den, der hier zuletzt angemeldet war (zugang.ts).
 */

const SCANNER = "/belege/scannen";
const pfad = pfadAus(location.pathname);
const imScanner = location.pathname.slice(pfad.length) === SCANNER;

/** Ob zu sehen ist, was wartet; geht zu, wenn sich jemand in einem anderen Tab abmeldet oder die App-Sperre greift */
function useOffen(konto: string): boolean {
  const [offen, setOffen] = useState(() => darfSehen(konto));
  useEffect(() => {
    const pruefe = () => setOffen(darfSehen(konto));
    const uhr = setInterval(pruefe, 5000);
    const ende = new AbortController();
    const { signal } = ende;
    for (const art of ["storage", "pageshow", "focus"]) addEventListener(art, pruefe, { signal });
    document.addEventListener("visibilitychange", pruefe, { signal });
    const bedient = () => {
      // Nach dem Aufwachen des Handys kommt die Berührung vor der nächsten Prüfung an
      if (hatSperre() && darfSehen(konto)) merkeBedienung();
      else pruefe();
    };
    for (const art of BEDIENUNG) addEventListener(art, bedient, { capture: true, passive: true, signal });
    return () => {
      clearInterval(uhr);
      ende.abort();
    };
  }, [konto]);
  return offen;
}

function OhneNetz({ konto, firma }: Eintrag) {
  const [erreichbar, setErreichbar] = useState(false);
  const offen = useOffen(konto);
  useEffect(() => {
    const frage = () =>
      fetch("/api/health", { cache: "no-store" }).then(
        (antwort) => setErreichbar(antwort.ok),
        () => setErreichbar(false),
      );
    const uhr = setInterval(frage, 10_000);
    addEventListener("online", frage);
    return () => {
      clearInterval(uhr);
      removeEventListener("online", frage);
    };
  }, []);
  return (
    <Scanner
      // Beim Zugehen verschwindet auch der Beleg, der gerade offen ist; seine Seiten bleiben auf dem Gerät
      key={String(offen)}
      gesperrt={!offen}
      wer={{ konto, firma }}
      offline
      erreichbar={erreichbar}
      mitListe={!imScanner}
      onSchliessen={() => location.assign(imScanner ? `${pfad}/belege` : location.href)}
    />
  );
}

/** Seiten ohne Firma und Firmen, in denen „Ohne Netz scannen“ aus ist: Welche gemeint ist, wählt ein Mensch */
function Wahl({ eintraege }: { eintraege: Eintrag[] }) {
  const firmen = eintraege.filter((e, i) => eintraege.findIndex(({ firma }) => firma.nr === e.firma.nr) === i);
  return (
    <main className="scan scan-hell">
      <div className="scan-flaeche scan-liste">
        <h1>OpenBuch ist gerade nicht erreichbar</h1>
        {firmen.length > 0 && <p>Belege scannen geht trotzdem:</p>}
        {firmen.map(({ firma }) => (
          <a key={firma.nr} className="btn" href={firma.pfad + SCANNER}>
            {firma.name || "Beleg scannen"}
          </a>
        ))}
      </div>
    </main>
  );
}

const eintraege = ohneNetz();
const einstellung = eintraege.find(({ firma }) => firma.pfad === pfad);
const { dataset } = document.documentElement;
const farben = einstellung ?? eintraege[0];
if (farben?.basis) dataset.basis = farben.basis;
if (farben?.vorgabe) dataset.vorgabe = farben.vorgabe;
// Zeigt die gespeicherte Farbe und den Modus; sonst erledigt das ein Skript im Kopf der Seite (__root.tsx)
previewTheme(null);
subscribeDevice(() => previewTheme(null));
createRoot(document.getElementById("scanner")!).render(einstellung ? <OhneNetz {...einstellung} /> : <Wahl eintraege={eintraege} />);
