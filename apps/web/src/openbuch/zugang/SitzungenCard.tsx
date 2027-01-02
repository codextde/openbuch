import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Accordion } from "../../components/Accordion.tsx";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { endSessionFn, type getMeinKonto, signOutEverywhereFn } from "../../server/functions/eigenes-konto.ts";
import { ANMELDEART } from "./anmeldeart.ts";

type Data = Awaited<ReturnType<typeof getMeinKonto>>;

/** Wo das eigene Konto gerade angemeldet ist und in welchen Browsern der Code entfällt */
export function SitzungenCard({ data }: { data: Data }) {
  const router = useRouter();
  const beenden = useServerFn(endSessionFn);
  const ueberall = useServerFn(signOutEverywhereFn);
  const { busy, notice, run } = useAction();
  const [fragt, setFragt] = useState(false);
  const beende = (art: "sitzung" | "browser", id: string, text: string) =>
    void run(async () => {
      await beenden({ data: { art, id } });
      await router.invalidate();
    }, text);
  return (
    <section className="card" aria-labelledby="sitzungen-heading">
      <h2 id="sitzungen-heading">Offene Sitzungen</h2>
      {data.sitzungen.map((sitzung) => (
        <div key={sitzung.id} className="history-row">
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <span style={{ fontWeight: 500 }}>
              {sitzung.geraet}{" "}
              {sitzung.aktuell && (
                <Status tone="ok" inline>
                  Diese Sitzung
                </Status>
              )}
            </span>
            <span className="small muted">
              angemeldet {formatDateTime(sitzung.seit)}
              {!sitzung.aktuell && `, zuletzt benutzt ${formatDate(sitzung.zuletzt)}`}
            </span>
          </div>
          {!sitzung.aktuell && (
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => beende("sitzung", sitzung.id, "Sitzung beendet.")}
              aria-label={`Sitzung ${sitzung.geraet} vom ${formatDateTime(sitzung.seit)} beenden`}
            >
              Beenden
            </button>
          )}
        </div>
      ))}
      {data.vertraut.length > 0 && (
        <>
          <h3 style={{ margin: "8px 0 0", fontSize: 16 }}>Vertraute Browser</h3>
          <p className="small muted" style={{ margin: 0 }}>
            Hier genügt nach dem Passwort bis zum Ablauf kein Code.
          </p>
          {data.vertraut.map((browser) => (
            <div key={browser.id} className="history-row">
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <span style={{ fontWeight: 500 }}>
                  {browser.geraet || "Unbekanntes Gerät"}
                  {browser.id === data.hierVertraut && " (dieser Browser)"}
                </span>
                <span className="small muted">bis {formatDate(browser.bis)}</span>
              </div>
              <button
                type="button"
                className="btn"
                disabled={busy}
                onClick={() => beende("browser", browser.id, "Browser vergessen. Dort ist wieder ein Code nötig.")}
                aria-label={`${browser.geraet || "Browser"} nicht mehr vertrauen`}
              >
                Vergessen
              </button>
            </div>
          ))}
        </>
      )}
      <div className="actions">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragt(true)}>
          Überall abmelden
        </button>
      </div>
      <NoticeBanner notice={notice} />
      <ConfirmDialog
        open={fragt}
        title="Überall abmelden?"
        confirmLabel="Überall abmelden"
        danger
        onConfirm={() =>
          void run(async () => {
            await ueberall();
            window.location.assign("/login");
          })
        }
        onClose={() => setFragt(false)}
      >
        <p>
          Alle Sitzungen enden, auch diese{data.vertraut.length > 0 && ", und kein Browser gilt mehr als vertraut"}. Danach meldest du dich neu an.
          {data.appGeraete.length > 0 && " Geräte mit der OpenBuch-App sind dann getrennt und müssen sich neu verbinden."}
        </p>
      </ConfirmDialog>
      <LetzteAnmeldungen anmeldungen={data.anmeldungen} />
    </section>
  );
}

function LetzteAnmeldungen({ anmeldungen }: { anmeldungen: Data["anmeldungen"] }) {
  const [offen, setOffen] = useState(false);
  const letzte = anmeldungen[0];
  if (!letzte) return null;
  return (
    <Accordion inKarte>
      <EinklappAbschnitt id="letzte-anmeldungen" titel="Letzte Anmeldungen" kurz={formatDateTime(letzte.am)} offen={offen} onOffen={setOffen}>
        <div>
          {anmeldungen.map((anmeldung) => (
            <div key={anmeldung.id} className="history-row small">
              <span>{formatDateTime(anmeldung.am)}</span>
              <span className="muted">{[ANMELDEART[anmeldung.art] ?? anmeldung.art, anmeldung.geraet].filter(Boolean).join(", ")}</span>
            </div>
          ))}
        </div>
      </EinklappAbschnitt>
    </Accordion>
  );
}
