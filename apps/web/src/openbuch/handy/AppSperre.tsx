import { useRouter } from "@tanstack/react-router";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "../../components/Icon.tsx";
import { authFehlertext } from "../../lib/auth-fehler.ts";
import { meldeBedienungFn, sperreJetztFn } from "../../server/functions/eigenes-konto.ts";
import { mitFirmenpfad } from "../firmen/pfad.ts";
import { SPERRE_MINUTEN } from "./sperre.ts";

/** Letzte Bedienung in Millisekunden, für alle Tabs dieses Browsers */
const SCHLUESSEL = "openbuch-bedienung";
const PAUSE_MS = SPERRE_MINUTEN * 60_000;
/** So oft höchstens erfährt der Server, dass jemand die App bedient (app-sperre.ts rechnet damit) */
const MELDEN_MS = 60_000;
const MERKEN_MS = 2_000;
const PRUEFEN_MS = 5_000;

const letzte = () => Number(localStorage.getItem(SCHLUESSEL)) || 0;
const still = () => {};

/** Legt sich nach zehn Minuten ohne Bedienung über die App. Die Sitzung sperrt der Server; Eingaben auf der Seite bleiben stehen */
export function AppSperre({ konto }: { konto: string }) {
  const [gesperrt, setGesperrt] = useState(false);
  const zu = useRef(false);
  useEffect(() => {
    // let: wann diese Seite zuletzt etwas gemerkt und gemeldet hat, ohne neu zu zeichnen
    let gemerkt = 0;
    // let: siehe oben
    let gemeldet = 0;
    const setze = (wert: boolean) => {
      if (wert === zu.current) return;
      zu.current = wert;
      setGesperrt(wert);
      if (wert) void sperreJetztFn().catch(still);
    };
    const bedient = () => {
      const jetzt = Date.now();
      if (zu.current || jetzt - gemerkt < MERKEN_MS) return;
      // Nach dem Aufwachen des Handys kommt die Berührung vor der nächsten Prüfung an
      if (gemerkt > 0 && jetzt - letzte() >= PAUSE_MS) return setze(true);
      gemerkt = jetzt;
      localStorage.setItem(SCHLUESSEL, String(jetzt));
      if (jetzt - gemeldet < MELDEN_MS) return;
      gemeldet = jetzt;
      void meldeBedienungFn().catch(still);
    };
    // Die Seite kam mit gültiger Sitzung, also ist sie gerade geöffnet worden
    bedient();
    const pruefe = () => setze(Date.now() - letzte() >= PAUSE_MS);
    const takt = setInterval(pruefe, PRUEFEN_MS);
    const ende = new AbortController();
    const { signal } = ende;
    for (const art of ["pointerdown", "keydown", "scroll"]) addEventListener(art, bedient, { capture: true, passive: true, signal });
    // Ein anderer Tab hat entsperrt, oder das Handy wacht auf
    for (const art of ["storage", "pageshow", "focus"]) addEventListener(art, pruefe, { signal });
    document.addEventListener("visibilitychange", pruefe, { signal });
    return () => {
      clearInterval(takt);
      ende.abort();
    };
  }, []);
  return gesperrt ? <Sperrbild konto={konto} onOffen={() => localStorage.setItem(SCHLUESSEL, String(Date.now()))} /> : null;
}

function Sperrbild({ konto, onOffen }: { konto: string; onOffen: () => void }) {
  const router = useRouter();
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    dialog.current?.showModal();
    document.documentElement.dataset.gesperrt = "";
    return () => {
      delete document.documentElement.dataset.gesperrt;
    };
  }, []);

  async function entsperren() {
    setBusy(true);
    setFehler(null);
    try {
      const { authClient } = await import("../../lib/auth-client.ts");
      const ergebnis = await authClient.signIn.passkey();
      if (ergebnis?.error) return setFehler(authFehlertext(ergebnis.error, "Entsperren fehlgeschlagen."));
      onOffen();
      // Hat sich jemand anderes angemeldet, gehört ihm die Seite darunter nicht
      if (ergebnis?.data?.user?.id !== konto) return window.location.assign("/");
      dispatchEvent(new Event("focus"));
      await router.invalidate();
    } catch {
      setFehler("OpenBuch ist gerade nicht erreichbar. Versuch es noch einmal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="app-sperre"
      aria-labelledby={id}
      onCancel={(event) => event.preventDefault()}
      // Ein zweites Esc schließt ihn in Chromium trotzdem
      onClose={(event) => event.currentTarget.isConnected && event.currentTarget.showModal()}
    >
      <Icon name="lock" size={32} />
      <h2 id={id}>OpenBuch ist gesperrt</h2>
      <p className="muted">Du hast es {SPERRE_MINUTEN} Minuten nicht benutzt. Was du eingegeben hast, bleibt stehen.</p>
      <button type="button" className="btn btn-primary" autoFocus disabled={busy} onClick={() => void entsperren()}>
        Mit Passkey entsperren
      </button>
      <a className="btn btn-ghost" href={`/login?hinweis=gesperrt&weiter=${encodeURIComponent(mitFirmenpfad(router.state.location.href))}`}>
        Anders anmelden
      </a>
      {fehler && (
        <p className="field-error" role="alert">
          {fehler}
        </p>
      )}
    </dialog>
  );
}
