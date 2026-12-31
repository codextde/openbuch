import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import { fehlerFelder } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getBelegordner, saveBelegordner } from "../../server/functions/belegordner.ts";
import { CloudAnmeldung, CloudOrdnerwahl, istCloud } from "./CloudFelder.tsx";

export type OrdnerDaten = Awaited<ReturnType<typeof getBelegordner>>;
export type Ordner = OrdnerDaten["ordner"][number];
type Werte = Pick<Ordner, "art" | "name" | "adresse" | "pfad" | "benutzer" | "ziel" | "aktiv">;

/** Wo ein Ordner liegen kann, in der Reihenfolge der Auswahl */
const ORTE: { value: Ordner["art"]; label: string }[] = [
  { value: "ordner", label: "Auf dem Server" },
  { value: "webdav", label: "Nextcloud oder WebDAV" },
  { value: "onedrive", label: "OneDrive" },
  { value: "googledrive", label: "Google Drive" },
  { value: "dropbox", label: "Dropbox" },
];

const HAUPTORDNER = "Der freigegebene Ordner selbst";

function LokalerOrdner({
  lokal,
  wert,
  onChange,
  fehler,
}: {
  lokal: OrdnerDaten["lokal"];
  wert: string;
  onChange: (wert: string) => void;
  fehler: string | undefined;
}) {
  if (!lokal)
    return (
      <div className="banner banner-info">
        <span>
          Auf diesem Server ist noch kein Ordner freigegeben. Binde ihn in den Container ein und nenn ihn in der Variable <code>OPENBUCH_BELEGORDNER</code>.
        </span>
      </div>
    );
  const namen = wert && !lokal.namen.includes(wert) ? [wert, ...lokal.namen] : lokal.namen;
  return (
    <Field label="Ordner" hint="Neue Unterordner erscheinen hier nach dem Neuladen der Seite" error={fehler || lokal.fehler || undefined}>
      {(control) => (
        <select {...control} name="adresse" value={wert} onChange={(event) => onChange(event.target.value)}>
          <option value="">{HAUPTORDNER}</option>
          {namen.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

function WebdavFelder({
  werte,
  setze,
  mitPasswort,
  fehler,
}: {
  werte: Werte;
  setze: (teil: Partial<Werte>) => void;
  mitPasswort: boolean;
  fehler: (feld: string) => string | undefined;
}) {
  return (
    <>
      <Field label="Adresse" hint="In Nextcloud unter Dateien › Einstellungen › WebDAV, dahinter der Name des Ordners" error={fehler("adresse")}>
        {(control) => (
          <input
            {...control}
            name="adresse"
            value={werte.adresse}
            onChange={(event) => setze({ adresse: event.target.value })}
            maxLength={1000}
            required
            autoCapitalize="none"
            spellCheck={false}
            inputMode="url"
          />
        )}
      </Field>
      <Field label="Benutzername" error={fehler("benutzer")}>
        {(control) => (
          <input
            {...control}
            name="benutzer"
            value={werte.benutzer}
            onChange={(event) => setze({ benutzer: event.target.value })}
            maxLength={200}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
          />
        )}
      </Field>
      <Field
        label={mitPasswort ? "Passwort (leer lassen zum Behalten)" : "Passwort"}
        hint="Nimm ein App-Passwort, nicht dein eigenes"
        error={fehler("passwort")}
      >
        {(control) => <input {...control} name="passwort" type="password" autoComplete="off" maxLength={500} />}
      </Field>
    </>
  );
}

/** Belegordner anlegen oder ändern; der Server prüft den Zugang vor dem Speichern */
export function OrdnerFormular({ daten, ordner, art, onFertig }: { daten: OrdnerDaten; ordner?: Ordner; art?: Ordner["art"]; onFertig: () => void }) {
  const { lokal, clouds } = daten;
  const router = useRouter();
  const speichern = useServerFn(saveBelegordner);
  const { busy, notice, run } = useAction();
  const [werte, setWerte] = useState<Werte>(
    ordner ?? { art: art ?? (lokal ? "ordner" : "webdav"), name: "", adresse: "", pfad: "", benutzer: "", ziel: "Übernommen", aktiv: true },
  );
  const [abgemeldet, setAbgemeldet] = useState("");
  const [vomServer, setVomServer] = useState<{ felder: readonly string[]; text: string }>({ felder: [], text: "" });
  const setze = (teil: Partial<Werte>) => setWerte((alt) => ({ ...alt, ...teil }));
  const webdav = werte.art === "webdav";
  const cloud = istCloud(werte.art) ? werte.art : null;
  const anmelden = cloud !== null && (!clouds[cloud].konto || clouds[cloud].entzogen);
  // Ohne freigegebenen Ordner oder Anmeldung gibt es noch nichts zu speichern
  const nochNicht = werte.art === "ordner" ? !lokal : anmelden;
  const { form, error, check } = useSubmitCheck({
    name: werte.name.trim() ? null : "Gib dem Belegordner einen Namen.",
    adresse:
      werte.adresse.trim() || werte.art === "ordner" || werte.art === "dropbox"
        ? null
        : webdav
          ? "Trag die WebDAV-Adresse des Ordners ein."
          : "Öffne den Ordner, den OpenBuch überwachen soll.",
    ziel: werte.ziel.trim() ? null : "Nenn den Unterordner für übernommene Dateien.",
  });
  const fehler = (feld: string): string | undefined =>
    (feld === "name" || feld === "adresse" || feld === "ziel" ? error(feld) : undefined) ?? (vomServer.felder[0] === feld ? vomServer.text : undefined);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const passwort = String(new FormData(event.currentTarget).get("passwort") ?? "");
    setVomServer({ felder: [], text: "" });
    void run(async () => {
      try {
        await speichern({ data: { ...werte, passwort, ...(ordner ? { id: ordner.id } : {}) } });
        await router.invalidate();
        onFertig();
      } catch (error) {
        const felder = fehlerFelder(error);
        if (felder.length === 0 || !(error instanceof Error)) throw error;
        setVomServer({ felder, text: error.message });
      }
    });
  }

  return (
    <form ref={form} onSubmit={onSubmit} noValidate aria-label={ordner ? `${ordner.name} bearbeiten` : "Belegordner hinzufügen"}>
      {!ordner && (
        <Field label="Wo liegt der Ordner?">
          {(control) => (
            <Select
              {...control}
              name="art"
              value={werte.art}
              options={ORTE}
              onChange={(wert) => {
                setAbgemeldet("");
                setze({ art: wert as Ordner["art"], adresse: "", pfad: "" });
              }}
            />
          )}
        </Field>
      )}
      {!nochNicht && (
        <Field label="Name" hint="Etwa Scanner oder Nextcloud" error={fehler("name")}>
          {(control) => (
            <input
              {...control}
              name="name"
              value={werte.name}
              onChange={(event) => setze({ name: event.target.value })}
              maxLength={100}
              required
              autoComplete="off"
            />
          )}
        </Field>
      )}
      {webdav && <WebdavFelder werte={werte} setze={setze} mitPasswort={ordner?.mitPasswort ?? false} fehler={fehler} />}
      {cloud && anmelden && abgemeldet && <NoticeBanner notice={{ tone: "ok", text: abgemeldet }} />}
      {cloud && anmelden && <CloudAnmeldung key={cloud} art={cloud} clouds={clouds} />}
      {cloud && !anmelden && (
        <CloudOrdnerwahl
          key={cloud}
          art={cloud}
          clouds={clouds}
          adresse={werte.adresse}
          pfad={werte.pfad}
          onChange={setze}
          abmelden={daten.ordner.every((o) => o.art !== cloud)}
          onAbgemeldet={setAbgemeldet}
          fehler={fehler("adresse")}
        />
      )}
      {werte.art === "ordner" && <LokalerOrdner lokal={lokal} wert={werte.adresse} onChange={(adresse) => setze({ adresse })} fehler={fehler("adresse")} />}
      {!nochNicht && (
        <>
          <Field label="Unterordner für übernommene Dateien" hint="OpenBuch legt ihn an und verschiebt jede übernommene Datei dorthin" error={fehler("ziel")}>
            {(control) => (
              <input
                {...control}
                name="ziel"
                value={werte.ziel}
                onChange={(event) => setze({ ziel: event.target.value })}
                maxLength={100}
                required
                autoComplete="off"
              />
            )}
          </Field>
          <label className="checkbox">
            <input type="checkbox" checked={werte.aktiv} onChange={(event) => setze({ aktiv: event.target.checked })} />
            Automatisch nachsehen
          </label>
        </>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onFertig}>
          Abbrechen
        </button>
        {!nochNicht && (
          <button type="submit" className="btn btn-primary" disabled={busy}>
            {busy ? "Prüfe …" : "Prüfen und speichern"}
          </button>
        )}
      </div>
    </form>
  );
}
