import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useId, useState } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { gleicheStammdatenAbFn, uebernehmeStammdatenFn } from "../../server/functions/krankenkassen.ts";
import { NewTabLink } from "../NewTabLink.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { UploadButton } from "../UploadButton.tsx";
import { satzText } from "./kassensatz.ts";

/* Sätze der eigenen Krankenkassen mit der amtlichen Stammdatendatei vergleichen und übernehmen (docs/lohn-krankenkassen.md) */

type Abgleich = Awaited<ReturnType<typeof gleicheStammdatenAbFn>>;
type Vorschlag = Abgleich["vorschlaege"][number];

function VorschlagZeile({ v, an, onChange }: { v: Vorschlag; an: boolean; onChange: (an: boolean) => void }) {
  return (
    <li>
      <div>
        <label className="checkbox">
          <input type="checkbox" checked={an} onChange={(e) => onChange(e.target.checked)} />
          <strong>{v.name}</strong>
        </label>
        {v.saetze.map(({ neu, bisher }) => {
          const [vorher, nachher] = [satzText(bisher), satzText(neu)];
          return (
            <p key={neu.gueltigAb} className="small">
              <strong>Ab {formatDate(neu.gueltigAb)}</strong>: {nachher}
              {vorher === nachher ? <span className="muted"> (unverändert)</span> : <span className="muted"> (bisher {vorher})</span>}
            </p>
          );
        })}
        {v.tarifEntfallen.length > 0 && (
          <p className="small">
            Deinen U1-Tarif gibt es {v.tarifEntfallen.join(", ")} nicht mehr. Vorgeschlagen ist der allgemeine; einen anderen wählst du danach bei der Kasse.
          </p>
        )}
      </div>
    </li>
  );
}

function Hinweise({ a }: { a: Abgleich }) {
  return (
    <>
      {a.fusionen.map((f) => (
        <div key={f.name} className="banner" role="note">
          {f.name} besteht nur bis {formatDate(f.bis)}
          {f.nachfolger ? ` und geht in ${f.nachfolger.name} auf (Betriebsnummer ${f.nachfolger.betriebsnummer})` : ""}. Trag die neue Kasse bei den Personen ab
          dem Monat danach ein.
        </div>
      ))}
      {a.unbekannt.length > 0 && (
        <p className="small" style={{ margin: 0 }}>
          Nicht in der Datei: {a.unbekannt.map((k) => `${k.name} (${k.betriebsnummer})`).join(", ")}. Stimmt die Betriebsnummer?
        </p>
      )}
    </>
  );
}

export function StammdatenAbgleich() {
  const id = useId();
  const router = useRouter();
  const abgleichen = useServerFn(gleicheStammdatenAbFn);
  const uebernehmen = useServerFn(uebernehmeStammdatenFn);
  const { busy, notice, setNotice, run } = useAction();
  const [a, setA] = useState<Abgleich | null>(null);
  const [ohne, setOhne] = useState<readonly string[]>([]);
  const gewaehlt = a?.vorschlaege.filter((v) => !ohne.includes(v.betriebsnummer)) ?? [];

  const lade = (datei?: File) =>
    run(async () => {
      const form = new FormData();
      if (datei) form.set("datei", datei);
      setA(null);
      setOhne([]);
      setA(await abgleichen({ data: form }));
    });
  const speichern = () =>
    run(async () => {
      await uebernehmen({
        data: gewaehlt.map(({ kasseId, name, betriebsnummer, saetze }) => ({ kasseId, name, betriebsnummer, saetze: saetze.map((s) => s.neu) })),
      });
      setA(null);
      await router.invalidate();
    }).then((ok) => ok && setNotice({ tone: "ok", text: "Sätze übernommen.", fokus: true }));

  return (
    <section className="card stack" aria-labelledby={id}>
      <h2 id={id} style={{ margin: 0 }}>
        Sätze aus der Stammdatendatei
      </h2>
      <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
        Zusatzbeitrag, U1 und U2 aller Kassen stehen in einer amtlichen Datei (§ 98a SGB IV). OpenBuch lädt sie von der{" "}
        <NewTabLink href="https://download.gkv-ag.de/">ITSG</NewTabLink>, vergleicht deine Kassen und fragt, bevor es etwas übernimmt. Mit dem Laden gelten die{" "}
        <NewTabLink href="https://download.gkv-ag.de/Hinweise">Nutzungsbedingungen</NewTabLink> der Datei.
      </p>
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => void lade()}>
          {busy && !a ? "Wird geladen …" : "Datei laden und vergleichen"}
        </button>
        <UploadButton className="btn btn-ghost" accept=".zip,.xml" disabled={busy} inputLabel="Stammdatendatei" onFiles={([datei]) => void lade(datei)}>
          Eigene Datei auswählen
        </UploadButton>
      </div>
      {a && (
        <div role="status" className="stack">
          <p style={{ margin: 0 }}>
            Stand der Datei: {formatDate(a.stand)}. {a.vorschlaege.length === 0 && "Deine Sätze stimmen mit ihr überein."}
          </p>
          <Hinweise a={a} />
          {a.vorschlaege.length > 0 && (
            <>
              <ul className="lohn-verlauf">
                {a.vorschlaege.map((v) => (
                  <VorschlagZeile
                    key={v.betriebsnummer}
                    v={v}
                    an={!ohne.includes(v.betriebsnummer)}
                    onChange={(an) => setOhne((o) => (an ? o.filter((n) => n !== v.betriebsnummer) : [...o, v.betriebsnummer]))}
                  />
                ))}
              </ul>
              <div className="actions">
                <button type="button" className="btn btn-primary" disabled={busy || gewaehlt.length === 0} onClick={() => void speichern()}>
                  Ausgewählte Sätze übernehmen
                </button>
              </div>
            </>
          )}
        </div>
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}
