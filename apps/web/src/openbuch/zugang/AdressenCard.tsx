import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { FormDialog } from "../../components/FormDialog.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { errorMessage, formatDateTime } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { dropEmailFn, type getMeinKonto, requestEmailFn } from "../../server/functions/eigenes-konto.ts";

type Data = Awaited<ReturnType<typeof getMeinKonto>>;
type Art = "anmeldung" | "zweite";

/** Anmeldeadresse und zweite Adresse; beide gelten erst nach der Bestätigung per E-Mail */
export function AdressenCard({ data }: { data: Data }) {
  const router = useRouter();
  const verwerfen = useServerFn(dropEmailFn);
  const { busy, notice, setNotice, run } = useAction();
  const [aendert, setAendert] = useState<Art | null>(null);
  const weg = (art: Art, text: string) =>
    void run(async () => {
      await verwerfen({ data: art });
      await router.invalidate();
    }, text);
  return (
    <section className="card" aria-labelledby="adressen-heading">
      <h2 id="adressen-heading">E-Mail-Adressen</h2>
      <Zeile
        titel={data.email}
        text="Damit meldest du dich an."
        offen={data.offeneAdresse && { ...data.offeneAdresse, verwerfen: () => weg("anmeldung", "Änderung verworfen.") }}
        busy={busy}
      >
        {data.post && (
          <button type="button" className="btn" disabled={busy} onClick={() => setAendert("anmeldung")} aria-label="Anmeldeadresse ändern">
            Ändern
          </button>
        )}
      </Zeile>
      <Zeile
        titel={data.zweite ?? "Keine zweite Adresse"}
        text="Bekommt Sicherheitshinweise und den Link, wenn du dein Passwort vergisst."
        offen={data.offeneZweite}
        busy={busy}
      >
        {data.post && (
          <button
            type="button"
            className="btn"
            disabled={busy}
            onClick={() => setAendert("zweite")}
            aria-label={data.zweite ? "Zweite Adresse ändern" : "Zweite Adresse hinzufügen"}
          >
            {data.zweite ? "Ändern" : "Hinzufügen"}
          </button>
        )}
        {(data.zweite || data.offeneZweite) && (
          <button
            type="button"
            className="btn btn-danger"
            disabled={busy}
            onClick={() => weg("zweite", "Zweite Adresse entfernt.")}
            aria-label="Zweite Adresse entfernen"
          >
            Entfernen
          </button>
        )}
      </Zeile>
      {!data.post && data.mehrere ? (
        <div className="banner banner-info">
          <span>
            „Passwort vergessen?“ erreicht dich gerade nicht, auch nicht über eine zweite Adresse. Dein Zugang gilt in mehreren Firmen, und keine davon soll
            solche E-Mails in ihrem Postausgang lesen können; ein eigener Versand der Installation fehlt noch. Mit einem <a href="#passkey-heading">Passkey</a>{" "}
            kommst du auch ohne Passwort hinein, am besten mit zweien auf verschiedenen Geräten.
          </span>
        </div>
      ) : (
        <p className="small muted" style={{ margin: 0, maxWidth: 760 }}>
          {data.post
            ? "Meldet sich ein neues Gerät an oder ändert sich an deinem Zugang etwas, bekommst du eine E-Mail."
            : "Zum Ändern und für Sicherheitshinweise braucht OpenBuch einen E-Mail-Versand. Ein Inhaber richtet ihn unter Einstellungen › E-Mail ein."}
        </p>
      )}
      {aendert && (
        <AdresseDialog
          art={aendert}
          onClose={() => setAendert(null)}
          onDone={(email) => {
            setAendert(null);
            setNotice({ tone: "ok", text: `Bestätige den Link in der E-Mail an ${email}. Erst dann gilt die Adresse.` });
            void router.invalidate();
          }}
        />
      )}
      <NoticeBanner notice={notice} />
    </section>
  );
}

function Zeile({
  titel,
  text,
  offen,
  busy,
  children,
}: {
  titel: string;
  text: string;
  offen: { email: string; bis: Date; verwerfen?: () => void } | null;
  busy: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="history-row">
      <div style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
        <span style={{ fontWeight: 500, overflowWrap: "anywhere" }}>{titel}</span>
        <span className="small muted">{text}</span>
        {offen && (
          <span className="small" style={{ overflowWrap: "anywhere" }}>
            {offen.email} wartet auf die Bestätigung, bis {formatDateTime(offen.bis)}.{" "}
            {offen.verwerfen && (
              <button type="button" className="link-button" disabled={busy} onClick={offen.verwerfen}>
                Verwerfen
              </button>
            )}
          </span>
        )}
      </div>
      <div className="actions">{children}</div>
    </div>
  );
}

function AdresseDialog({ art, onClose, onDone }: { art: Art; onClose: () => void; onDone: (email: string) => void }) {
  const anfordern = useServerFn(requestEmailFn);
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "").trim();
    setBusy(true);
    setFehler(null);
    try {
      await anfordern({ data: { email, art } });
      onDone(email);
    } catch (e) {
      setFehler(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <FormDialog open title={art === "anmeldung" ? "Anmeldeadresse ändern" : "Zweite Adresse"} onClose={onClose}>
      <form noValidate className="stack" onSubmit={nachPruefung(onSubmit)}>
        <Field
          label={art === "anmeldung" ? "Neue E-Mail" : "E-Mail"}
          hint={
            art === "anmeldung"
              ? "Du bekommst dort einen Link, der eine Stunde gilt. Bis du ihn bestätigst, bleibt es bei der bisherigen Adresse."
              : "Du bekommst dort einen Link zum Bestätigen."
          }
        >
          {(control) => <input {...control} name="email" type="email" maxLength={200} autoComplete="email" required />}
        </Field>
        {fehler && (
          <p className="field-error" role="alert" style={{ margin: 0 }}>
            {fehler}
          </p>
        )}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Link senden
          </button>
        </div>
      </form>
    </FormDialog>
  );
}
