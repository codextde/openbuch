import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { errorMessage, formatDate, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { entscheideSendungFn, getKanzleiversand, saveKanzleiversandFn, sendeAnKanzleiFn } from "../../server/functions/kanzleiversand.ts";

type Stand = Awaited<ReturnType<typeof getKanzleiversand>>;
type Problem = Stand["probleme"][number];

const belege = (n: number) => (n === 1 ? "1 Beleg" : `${n} Belege`);

/** Einstellungen › Meine Steuerberatung: Belege von selbst per E-Mail an die Kanzlei oder die Upload-Adresse ihres Programms */
export function KanzleiversandKarte() {
  const laden = useServerFn(getKanzleiversand);
  const [stand, setStand] = useState<Stand | null>(null);
  const [fehler, setFehler] = useState("");
  const neu = () =>
    laden().then(setStand, (error: unknown) => {
      setFehler(errorMessage(error));
    });
  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen; danach lädt jede Aktion selbst neu
  useEffect(() => void neu(), []);
  return (
    <section className="card stack" aria-labelledby="kanzleiversand-heading" style={{ gap: 12 }}>
      <h2 id="kanzleiversand-heading" style={{ margin: 0 }}>
        Belege von selbst weitergeben
      </h2>
      <p className="small muted" style={{ margin: 0 }}>
        OpenBuch sendet jeden Beleg einmal als PDF an eine E-Mail-Adresse deiner Kanzlei. Viele Kanzleiprogramme haben eine solche Upload-Adresse; die Kanzlei
        richtet sie ein und nennt sie dir.
      </p>
      {fehler && <NoticeBanner notice={{ tone: "danger", text: fehler }} />}
      {stand && <Einstellung key={JSON.stringify(stand.einstellung)} stand={stand} onNeu={neu} />}
      {stand && (stand.einstellung.aktiv || stand.probleme.length > 0) && <Uebersicht stand={stand} onNeu={neu} />}
    </section>
  );
}

function Einstellung({ stand, onNeu }: { stand: Stand; onNeu: () => Promise<void> }) {
  const save = useServerFn(saveKanzleiversandFn);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState(stand.einstellung);
  const setze = (neu: Partial<typeof werte>) => setWerte((alt) => ({ ...alt, ...neu }));

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await save({ data: werte });
      await onNeu();
    }, "Gespeichert.");
  }

  return (
    <form noValidate className="stack" onSubmit={nachPruefung(onSubmit)} aria-label="Belege weitergeben" style={{ gap: 12 }}>
      <label className="checkbox">
        <input type="checkbox" checked={werte.aktiv} onChange={(e) => setze({ aktiv: e.target.checked })} />
        <span>Belege jede Stunde senden</span>
      </label>
      {werte.aktiv && (
        <>
          {stand.absender ? (
            <p className="small" style={{ margin: 0 }}>
              Absender ist <strong>{stand.absender}</strong>. Die Kanzlei muss diese Adresse freigeben, sonst weist ihr Programm die E-Mails ab.
            </p>
          ) : (
            <p className="small" style={{ margin: 0 }}>
              Richte zuerst dein{" "}
              <Link to="/einstellungen" search={{ bereich: "email" }}>
                E-Mail-Postfach
              </Link>{" "}
              ein.
            </p>
          )}
          <div className="form-grid">
            <Field label="Adresse für Eingangsbelege" hint="Auch für Belege zur Kasse und zu Bankbuchungen.">
              {(control) => (
                <input
                  {...control}
                  type="email"
                  maxLength={200}
                  autoComplete="off"
                  value={werte.adresseEingang}
                  onChange={(e) => setze({ adresseEingang: e.target.value.trim() })}
                />
              )}
            </Field>
            <Field label="Adresse für Ausgangsrechnungen" hint="Leer: Deine Rechnungen gehen nicht mit.">
              {(control) => (
                <input
                  {...control}
                  type="email"
                  maxLength={200}
                  autoComplete="off"
                  value={werte.adresseAusgang}
                  onChange={(e) => setze({ adresseAusgang: e.target.value.trim() })}
                />
              )}
            </Field>
            <Field label="Belege ab" hint="Nach dem Belegdatum. Was du schon übergeben hast, soll davor liegen.">
              {(control) => <DatumFeld {...control} value={werte.ab} onChange={(ab) => setze({ ab })} required />}
            </Field>
          </div>
          <label className="checkbox">
            <input type="checkbox" checked={werte.nurGebucht} onChange={(e) => setze({ nurGebucht: e.target.checked })} />
            <span>Eingangsbelege erst senden, wenn sie gebucht sind</span>
          </label>
          <label className="checkbox">
            <input type="checkbox" checked={werte.mitXml} onChange={(e) => setze({ mitXml: e.target.checked })} />
            <span>
              XML-Dateien von E-Rechnungen mitsenden
              <span className="small muted" style={{ display: "block" }}>
                Nur, wenn die Kanzlei es wünscht. Die Upload-Adresse von DATEV nimmt nur PDF und TIFF.
              </span>
            </span>
          </label>
        </>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}

function Uebersicht({ stand, onNeu }: { stand: Stand; onNeu: () => Promise<void> }) {
  const sende = useServerFn(sendeAnKanzleiFn);
  const entscheide = useServerFn(entscheideSendungFn);
  const { busy, notice, setNotice, run } = useAction();

  const onSenden = () =>
    void run(async () => {
      const { gesendet, fehler, rest, postfach } = await sende();
      await onNeu();
      const text = [`${belege(gesendet)} gesendet.`, rest > 0 && `${belege(rest)} folgen mit den nächsten Läufen.`].filter(Boolean).join(" ");
      if (postfach) return setNotice(gesendet > 0 ? { tone: "info", text } : null);
      setNotice(fehler > 0 ? { tone: "danger", text: `${text} ${belege(fehler)} ging nicht hinaus, siehe unten.` } : { tone: "ok", text });
    });
  const onEntscheiden = (id: string, was: "erneut" | "erledigt") =>
    void run(async () => {
      await entscheide({ data: { id, was } });
      await onNeu();
    });

  return (
    <div className="stack" style={{ gap: 12 }}>
      <dl className="facts">
        <dt>Gesendet</dt>
        <dd>
          {belege(stand.gesendet)}
          {stand.zuletzt && `, zuletzt am ${formatDateTime(stand.zuletzt)}`}
        </dd>
        <dt>Wartet</dt>
        <dd>{belege(stand.wartet)}</dd>
        {stand.zuAlt > 0 && (
          <>
            <dt>Zu alt</dt>
            <dd>
              {belege(stand.zuAlt)}
              <span className="small muted" style={{ display: "block" }}>
                Nachgetragen, mit Datum vor dem {formatDate(stand.einstellung.ab)}. Leg „Belege ab“ früher, damit sie mitgehen, oder gib sie selbst weiter.
              </span>
            </dd>
          </>
        )}
      </dl>
      {stand.postfachFehler && (
        <NoticeBanner
          notice={{
            tone: "danger",
            text: `Dein Postfach sendet gerade nicht: ${stand.postfachFehler.replace(/[.\s]*$/, ".")} Die Belege warten, OpenBuch versucht es jede Stunde wieder.`,
            ruhig: true,
          }}
        />
      )}
      {stand.einstellung.aktiv && stand.wartet > 0 && stand.absender && (
        <div className="actions">
          <button type="button" className="btn" disabled={busy} onClick={onSenden}>
            {busy ? "Sendet …" : "Jetzt senden"}
          </button>
        </div>
      )}
      <NoticeBanner notice={notice} />
      {stand.probleme.length > 0 && (
        <table className="report-table stack-table" aria-label="Nicht übergeben">
          <thead>
            <tr>
              <th scope="col">Beleg</th>
              <th scope="col">Warum nicht übergeben</th>
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {stand.probleme.map((p) => (
              <tr key={p.id}>
                <th scope="row" data-label="Beleg">
                  <Quelle problem={p} />
                </th>
                <td data-label="Warum nicht übergeben">
                  {p.fehler}
                  {p.status === "ungewiss" && " Frag nach, ob der Beleg da ist."}
                </td>
                <td>
                  <div className="actions">
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      aria-label={`${p.name} erneut senden`}
                      onClick={() => onEntscheiden(p.id, "erneut")}
                    >
                      Erneut senden
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      disabled={busy}
                      aria-label={`${p.name} als übergeben abhaken`}
                      onClick={() => onEntscheiden(p.id, "erledigt")}
                    >
                      Übergeben
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Quelle({ problem: { art, quelleId, name } }: { problem: Problem }) {
  if (art === "beleg")
    return (
      <Link to="/belege/$id" params={{ id: quelleId }}>
        {name}
      </Link>
    );
  if (art === "rechnung")
    return (
      <Link to="/rechnungen/$id" params={{ id: quelleId }}>
        {name}
      </Link>
    );
  return name;
}
