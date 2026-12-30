import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { previewTheme, subscribeDevice } from "../../lib/theme.ts";
import { ohneNetz } from "./einstellung.ts";
import { Scanner } from "./Scanner.tsx";

/*
 * Einstieg der Seite ohne Netz: Der Service Worker (worker.ts) liefert sie vom Gerät, wenn der Server nicht antwortet. Sie
 * kennt nur den Scanner und was hier wartet; Daten der Firma gibt es ohne Server nicht.
 */

function OhneNetz({ konto }: { konto: string }) {
  const [erreichbar, setErreichbar] = useState(false);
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
      konto={konto}
      offline
      erreichbar={erreichbar}
      mitListe={location.pathname !== "/belege/scannen"}
      onSchliessen={() => location.assign(location.pathname === "/belege/scannen" ? "/belege" : location.href)}
    />
  );
}

const einstellung = ohneNetz();
const { dataset } = document.documentElement;
if (einstellung?.basis) dataset.basis = einstellung.basis;
if (einstellung?.vorgabe) dataset.vorgabe = einstellung.vorgabe;
// Zeigt die gespeicherte Farbe und den Modus; sonst erledigt das ein Skript im Kopf der Seite (__root.tsx)
previewTheme(null);
subscribeDevice(() => previewTheme(null));
createRoot(document.getElementById("scanner")!).render(einstellung ? <OhneNetz konto={einstellung.konto} /> : <p>OpenBuch ist gerade nicht erreichbar.</p>);
