import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import type { getInbox } from "../../server/functions/inbox.ts";
import { savePostfachZusatz } from "../../server/functions/openbuch-rechnungsadresse.ts";
import { adressmail, mailtoLink } from "./adressmail.ts";

type Data = Awaited<ReturnType<typeof getInbox>>;

/** Warum es gerade keine Rückmeldung geben kann; null, wenn alles da ist */
function hindernis({ settings, openbuch }: Data): string | null {
  if (!settings?.allowedSenders.length) return "Dafür trägst du oben zuerst freigegebene Absender ein.";
  return openbuch.versand ? null : "Dafür richtest du oben zuerst den E-Mail-Versand ein.";
}

/** Adresse, an die Lieferanten ihre Rechnungen schicken, mit fertigem Text, und die Rückmeldung bei unbrauchbaren Dateien */
export function RechnungsadresseKarte({ data }: { data: Data }) {
  const router = useRouter();
  const save = useServerFn(savePostfachZusatz);
  const { busy, notice, setNotice, run } = useAction();
  const { settings: s, openbuch } = data;
  const [adresse, setAdresse] = useState(openbuch.adresse || (s?.username.includes("@") ? s.username : ""));
  const [rueckmeldung, setRueckmeldung] = useState(openbuch.rueckmeldung);
  const grund = hindernis(data);
  const mail = adressmail(adresse.trim() || "…", openbuch.firma);

  const speichern = () =>
    void run(async () => {
      await save({ data: { adresse: adresse.trim(), rueckmeldung } });
      setNotice({ tone: "ok", text: "Gespeichert." });
      await router.invalidate();
    });
  const kopieren = () =>
    void run(async () => {
      await navigator.clipboard.writeText(mail.text);
      setNotice({ tone: "ok", text: "Text kopiert." });
    });

  return (
    <form
      noValidate
      className="card form-card"
      aria-labelledby="rechnungsadresse-heading"
      onSubmit={nachPruefung((event) => {
        event.preventDefault();
        speichern();
      })}
    >
      <div className="form-card-head">
        <h2 id="rechnungsadresse-heading">Adresse für Rechnungen</h2>
        <p className="small muted">Sag deinen Lieferanten, wohin sie Rechnungen schicken: Dann liegen sie ohne dein Zutun bei den Belegen.</p>
      </div>
      <section className="form-section" aria-labelledby="rechnungsadresse-text">
        <h3 id="rechnungsadresse-text">Text an Lieferanten</h3>
        <Field
          label="Adresse"
          hint="Die Adresse des Postfachs oben oder eine, die dorthin weiterleitet. Sie steht dann auch am Kontakt jedes Lieferanten bereit."
        >
          {(control) => (
            <input
              {...control}
              type="email"
              autoComplete="off"
              value={adresse}
              onChange={(e) => setAdresse(e.target.value)}
              placeholder="rechnungen@firma.example"
            />
          )}
        </Field>
        <blockquote className="rechnungsadresse-text small">{mail.text}</blockquote>
        <div className="actions">
          <button type="button" className="btn" disabled={busy || !adresse.trim()} onClick={kopieren}>
            Text kopieren
          </button>
          {adresse.trim() && (
            <a className="btn" href={mailtoLink("", mail)}>
              Als E-Mail öffnen
            </a>
          )}
        </div>
      </section>
      <section className="form-section" aria-labelledby="rechnungsadresse-rueckmeldung">
        <h3 id="rechnungsadresse-rueckmeldung">Unbrauchbare Dateien</h3>
        <div className="checkbox-hinted">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={rueckmeldung}
              disabled={grund !== null && !rueckmeldung}
              aria-describedby="rueckmeldung-hint"
              onChange={(e) => setRueckmeldung(e.target.checked)}
            />
            Absender Bescheid geben
          </label>
          <span id="rueckmeldung-hint" className="field-hint">
            {grund ??
              "Wird aus einer Datei kein Beleg, etwa aus einem Word-Dokument, schreibt OpenBuch dem Absender, welche fehlt. Das gilt nur für freigegebene Absender, nie für unbekannte und nie für automatische Mails."}
          </span>
        </div>
        <NoticeBanner notice={notice} />
      </section>
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          Speichern
        </button>
      </div>
    </form>
  );
}
