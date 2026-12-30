import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Accordion } from "../../components/Accordion.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { archiveFirma, getFirmenStand, restartForFirma, retryFirma } from "../../server/functions/firmen.ts";
import type { FirmaImUeberblick, FirmenVerwaltung } from "../../server/modules/firmen/index.ts";

const NACHFRAGEN_MS = 3000;

/** Solange eine Firma entsteht, fragt die Seite nach und lädt sich neu, sobald sich etwas geändert hat */
function useNachfragen(verwaltung: FirmenVerwaltung) {
  const router = useRouter();
  const stand = useServerFn(getFirmenStand);
  const jetzt = JSON.stringify(verwaltung);
  const wartet = verwaltung.laeuft || (verwaltung.neustart === null && verwaltung.offen.some(({ fehler }) => !fehler));
  useEffect(() => {
    if (!wartet) return;
    const uhr = setInterval(() => {
      // Beim Wechsel in die Zentrale oder beim Neustart antwortet der Server kurz nicht; die nächste Runde fragt wieder
      stand()
        .then((neu) => (JSON.stringify(neu) === jetzt ? undefined : router.invalidate()))
        .catch(() => undefined);
    }, NACHFRAGEN_MS);
    return () => clearInterval(uhr);
  }, [wartet, jetzt, router, stand]);
}

/** Wartet, bis der Server weg war und wieder antwortet, dann lädt die Seite neu */
function aufNeustartWarten() {
  // let: Erst nach einem Fehlschlag ist eine Antwort die des neu gestarteten Servers
  let warWeg = false;
  setInterval(() => {
    fetch("/api/health", { cache: "no-store" }).then(
      (antwort) => {
        if (antwort.ok && warWeg) window.location.reload();
        warWeg ||= !antwort.ok;
      },
      () => {
        warWeg = true;
      },
    );
  }, NACHFRAGEN_MS);
}

const NEUSTART = {
  knopf: "Der Neustart dauert etwa eine Minute; solange ist OpenBuch für niemanden erreichbar.",
  "von-hand": "Starte OpenBuch auf dem Server neu.",
  extern: "Auf dem Server migriert ein eigener Dienst (HABEN_MIGRATION=extern): Starte zuerst ihn, danach OpenBuch.",
} as const;

function Neustart({ art }: { art: keyof typeof NEUSTART }) {
  const starten = useServerFn(restartForFirma);
  const { busy, notice, run } = useAction();
  const [laeuft, setLaeuft] = useState(false);
  const neuStarten = () =>
    run(async () => {
      await starten();
      setLaeuft(true);
      aufNeustartWarten();
    });
  if (laeuft) return <p role="status">OpenBuch startet neu und legt dabei die Datenbank an. Diese Seite lädt sich danach von selbst.</p>;
  return (
    <>
      <p>
        Die Datenbank der neuen Firma entsteht beim nächsten Start. {NEUSTART[art]}
      </p>
      {art === "knopf" && (
        <div className="actions">
          <button type="button" className="btn btn-primary" onClick={() => void neuStarten()} disabled={busy}>
            Jetzt neu starten
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
    </>
  );
}

export function OffeneAuftraege({ verwaltung }: { verwaltung: FirmenVerwaltung }) {
  useNachfragen(verwaltung);
  const router = useRouter();
  const wiederholen = useServerFn(retryFirma);
  const { busy, notice, run } = useAction();
  if (verwaltung.offen.length === 0) return null;
  const nochmal = (nr: number) =>
    run(async () => {
      await wiederholen({ data: nr });
      await router.invalidate();
    });
  return (
    <section className="card stack" aria-labelledby="firmen-offen">
      <h2 id="firmen-offen">Neue Firma</h2>
      {verwaltung.offen.map(({ nr, name, fehler }) => (
        <div key={nr} className="stack">
          {fehler ? (
            <>
              <div role="alert" className="banner banner-danger">
                „{name}“ ist noch nicht fertig: {fehler}
              </div>
              <div className="actions">
                <button type="button" className="btn" onClick={() => void nochmal(nr)} disabled={busy || verwaltung.laeuft}>
                  Erneut versuchen
                </button>
              </div>
            </>
          ) : (
            verwaltung.neustart === null && <p role="status">„{name}“ wird angelegt. Das dauert etwa eine Minute, du kannst solange weiterarbeiten.</p>
          )}
        </div>
      ))}
      {verwaltung.neustart && <Neustart art={verwaltung.neustart} />}
      <NoticeBanner notice={notice} />
    </section>
  );
}

/** Archivieren nimmt eine Firma aus dem Umschalter, mehr nicht; zurückholen geht jederzeit */
export function FirmenVerwalten({ firmen, archiviert }: { firmen: readonly FirmaImUeberblick[]; archiviert: FirmenVerwaltung["archiviert"] }) {
  const router = useRouter();
  const aendern = useServerFn(archiveFirma);
  const { busy, notice, run } = useAction();
  const [frage, setFrage] = useState<{ nr: number; name: string } | null>(null);
  const [offen, setOffen] = useState(false);
  const weitere = firmen.filter(({ nr }) => nr !== 1);
  if (weitere.length === 0 && archiviert.length === 0) return null;
  const setzen = (nr: number, archivieren: boolean, text: string) =>
    run(async () => {
      await aendern({ data: { nr, archivieren } });
      await router.invalidate();
    }, text);
  return (
    <Accordion>
      <EinklappAbschnitt id="firmen-verwalten" titel="Firmen verwalten" offen={offen} onOffen={setOffen} ebene={2}>
        <ul className="firmen-liste firmen-verwalten">
          {weitere.map(({ nr, name }) => (
            <li key={nr}>
              {name}
              <button type="button" className="btn btn-sm" onClick={() => setFrage({ nr, name })} disabled={busy} aria-label={`${name} archivieren`}>
                Archivieren
              </button>
            </li>
          ))}
          {archiviert.map(({ nr, name }) => (
            <li key={nr}>
              {name} (archiviert)
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => void setzen(nr, false, `„${name}“ steht wieder bei deinen Firmen.`)}
                disabled={busy}
                aria-label={`${name} zurückholen`}
              >
                Zurückholen
              </button>
            </li>
          ))}
        </ul>
        <NoticeBanner notice={notice} />
      </EinklappAbschnitt>
      <ConfirmDialog
        open={frage !== null}
        title={`Firma „${frage?.name ?? ""}“ archivieren?`}
        confirmLabel="Archivieren"
        onConfirm={() => frage && void setzen(frage.nr, true, `„${frage.name}“ ist archiviert.`)}
        onClose={() => setFrage(null)}
      >
        <p>
          Niemand kann sie mehr öffnen, Bankabruf, Erinnerungen und Serienrechnungen halten an. Daten, Belege und Backup bleiben, zurückholen geht jederzeit.
        </p>
      </ConfirmDialog>
    </Accordion>
  );
}
