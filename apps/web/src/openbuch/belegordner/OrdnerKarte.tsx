import { Link, useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { ScrollTable } from "../../components/ScrollTable.tsx";
import { Status } from "../../components/Status.tsx";
import { formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { fetchBelegordner, removeBelegordner } from "../../server/functions/belegordner.ts";
import { CloudAnmeldung, istCloud, trennungText } from "./CloudFelder.tsx";
import { type Ordner, type OrdnerDaten, OrdnerFormular } from "./OrdnerFormular.tsx";

type Datei = Ordner["dateien"][number];
type Ergebnis = Awaited<ReturnType<typeof fetchBelegordner>>;

const ERGEBNIS: Record<Datei["ergebnis"], { tone: "ok" | "neutral" | "warn"; text: string }> = {
  uebernommen: { tone: "ok", text: "Übernommen" },
  doppelt: { tone: "neutral", text: "War schon da" },
  abgelehnt: { tone: "warn", text: "Abgelehnt" },
};

const belege = (anzahl: number): string => (anzahl === 1 ? "1 Beleg" : `${anzahl.toLocaleString("de-DE")} Belege`);

function ergebnisText({ neu, doppelt, abgelehnt, warten }: Ergebnis): string {
  const teile = [
    neu > 0 ? `${belege(neu)} übernommen` : "",
    doppelt > 0 ? `${belege(doppelt)} schon da` : "",
    abgelehnt > 0 ? `${belege(abgelehnt)} abgelehnt` : "",
    warten > 0 ? `${belege(warten)} noch in Arbeit` : "",
  ].filter(Boolean);
  return teile.length > 0 ? `${teile.join(", ")}.` : "Keine neuen Belege.";
}

/** Wo der Ordner liegt, in der Cloud mit Anbieter und Konto */
function ortVon(ordner: Ordner, clouds: OrdnerDaten["clouds"]): string {
  if (!istCloud(ordner.art)) return ordner.adresse || "Der freigegebene Ordner";
  const { name, konto } = clouds[ordner.art];
  return `${ordner.pfad || "Der Ordner deiner App"} in ${name} (${konto})`;
}

function Stand({ ordner }: { ordner: Ordner }) {
  if (!ordner.aktiv) return <Status tone="neutral">Angehalten</Status>;
  if (ordner.letzterFehler) return <Status tone="warn">Gestört</Status>;
  return (
    <Status tone="ok" inline detail={ordner.letzterLauf ? `nachgesehen ${formatDateTime(ordner.letzterLauf)}` : "noch nicht nachgesehen"}>
      Wird überwacht
    </Status>
  );
}

function Dateien({ dateien, name }: { dateien: Datei[]; name: string }) {
  return (
    <ScrollTable className="report-table stack-table" aria-label={`Letzte Dateien aus ${name}`}>
      <thead>
        <tr>
          <th>Datei</th>
          <th>Wann</th>
          <th>Ergebnis</th>
        </tr>
      </thead>
      <tbody>
        {dateien.map((d) => (
          <tr key={d.id}>
            <td style={{ overflowWrap: "anywhere" }}>
              {d.documentId ? (
                <Link to="/belege/$id" params={{ id: d.documentId }}>
                  {d.name}
                </Link>
              ) : (
                d.name
              )}
            </td>
            <td data-label="Wann">{formatDateTime(d.am)}</td>
            <td data-label="Ergebnis">
              <Status tone={ERGEBNIS[d.ergebnis].tone} detail={d.ergebnis === "abgelehnt" ? d.grund : ""}>
                {ERGEBNIS[d.ergebnis].text}
              </Status>
            </td>
          </tr>
        ))}
      </tbody>
    </ScrollTable>
  );
}

/** Ein Belegordner: Stand, letzte Dateien, nachsehen, ändern, entfernen */
export function OrdnerKarte({ ordner, daten, onEntfernt }: { ordner: Ordner; daten: OrdnerDaten; onEntfernt: (text: string) => void }) {
  const router = useRouter();
  const holen = useServerFn(fetchBelegordner);
  const entfernen = useServerFn(removeBelegordner);
  const { busy, notice, setNotice, run } = useAction();
  const [bearbeiten, setBearbeiten] = useState(false);
  const [weg, setWeg] = useState(false);
  const [anmelden, setAnmelden] = useState(false);
  const id = `ordner-${ordner.id}`;
  const cloud = istCloud(ordner.art) ? ordner.art : null;
  const konto = cloud && daten.clouds[cloud];
  const letzter = cloud !== null && daten.ordner.filter((o) => o.art === cloud).length === 1;

  const nachsehen = () =>
    run(async () => {
      try {
        const ergebnis = await holen({ data: { id: ordner.id } });
        setNotice({ tone: "ok", text: ergebnisText(ergebnis) });
      } finally {
        await router.invalidate();
      }
    });

  return (
    <section className="card" aria-labelledby={id}>
      <h2 id={id}>{ordner.name}</h2>
      {konto?.entzogen ? (
        <div className="banner banner-danger" role="alert">
          <span>{konto.letzterFehler || `${konto.bei} hat den Zugriff auf ${konto.konto} beendet. Melde dich neu an, dann holt OpenBuch weiter Belege.`}</span>
        </div>
      ) : (
        ordner.letzterFehler && (
          <div className="banner banner-warn" role="status">
            <span>{ordner.letzterFehler}</span>
          </div>
        )
      )}
      <dl className="facts" style={{ maxWidth: 560 }}>
        <dt>Stand</dt>
        <dd>
          <Stand ordner={ordner} />
        </dd>
        <dt>Ordner</dt>
        <dd style={{ overflowWrap: "anywhere" }}>{ortVon(ordner, daten.clouds)}</dd>
        <dt>Übernommene Dateien</dt>
        <dd style={{ overflowWrap: "anywhere" }}>im Unterordner „{ordner.ziel}“</dd>
      </dl>
      {ordner.dateien.length > 0 && <Dateien dateien={ordner.dateien} name={ordner.name} />}
      {!konto?.entzogen && <NoticeBanner notice={notice} />}
      <div className="actions">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setWeg(true)}>
          Entfernen
        </button>
        {!konto?.entzogen && (
          <button type="button" className="btn" disabled={busy} onClick={() => setBearbeiten(true)}>
            Bearbeiten
          </button>
        )}
        {konto?.entzogen ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => setAnmelden(true)}>
            Neu anmelden
          </button>
        ) : (
          <button type="button" className="btn" disabled={busy} onClick={() => void nachsehen()}>
            {busy ? "Sehe nach …" : "Jetzt nachsehen"}
          </button>
        )}
      </div>
      {cloud && (
        <FormDialog open={anmelden} title={`Neu bei ${daten.clouds[cloud].bei} anmelden`} onClose={() => setAnmelden(false)}>
          <CloudAnmeldung art={cloud} clouds={daten.clouds} />
        </FormDialog>
      )}
      <FormDialog open={bearbeiten} title={`${ordner.name} bearbeiten`} onClose={() => setBearbeiten(false)}>
        <OrdnerFormular daten={daten} ordner={ordner} onFertig={() => setBearbeiten(false)} />
      </FormDialog>
      <ConfirmDialog
        open={weg}
        title={`${ordner.name} entfernen?`}
        confirmLabel="Entfernen"
        danger
        onClose={() => setWeg(false)}
        onConfirm={() =>
          void run(async () => {
            const trennung = await entfernen({ data: { id: ordner.id } });
            onEntfernt(cloud ? trennungText(daten.clouds[cloud], trennung) : "");
            await router.invalidate();
          })
        }
      >
        <p>OpenBuch sieht nicht mehr in diesen Ordner. Die Dateien darin und übernommene Belege bleiben.</p>
        {letzter && <p>Es ist der letzte Ordner in {konto!.name}: OpenBuch löscht auch die Anmeldung dort.</p>}
      </ConfirmDialog>
    </section>
  );
}
