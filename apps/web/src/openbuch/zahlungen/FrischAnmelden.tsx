import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { TwoFactorChallenge } from "../../components/TwoFactorChallenge.tsx";
import { authClient } from "../../lib/auth-client.ts";
import { authFehlertext } from "../../lib/auth-fehler.ts";
import { erneuereSsoVonHand } from "../../lib/sso-erneuerung.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { getSendeanmeldung } from "../../server/functions/zahlungsauftraege.ts";
import { PasswortEingabe } from "../zugang/PasswortEingabe.tsx";

type Stand = Awaited<ReturnType<typeof getSendeanmeldung>>;

/** Führt einen Schritt aus, der eine frische Anmeldung braucht. Ist sie zu alt, wartet er auf `FrischAnmelden`. Seine Fehler zeigt der Schritt selbst */
export function useFrischeAnmeldung() {
  const laden = useServerFn(getSendeanmeldung);
  const [offen, setOffen] = useState<{ stand: Stand; schritt: () => Promise<unknown> } | null>(null);
  return {
    stand: offen?.stand ?? null,
    mitAnmeldung: async (schritt: () => Promise<unknown>) => {
      const stand = await laden();
      if (!stand.frisch) return setOffen({ stand, schritt });
      await schritt();
    },
    /** Nach der Anmeldung: Nur dieselbe Person setzt fort, was sie begonnen hat */
    fortsetzen: async () => {
      if (!offen) return;
      const { ich, frisch } = await laden();
      if (ich !== offen.stand.ich) throw new Error("Du bist jetzt mit einem anderen Zugang angemeldet. Lade die Seite neu, bevor du sendest.");
      if (!frisch) throw new Error("Die Anmeldung ist nicht angekommen. Versuche es noch einmal.");
      setOffen(null);
      await offen.schritt();
    },
    abbrechen: () => setOffen(null),
  };
}

export type FrischeAnmeldung = ReturnType<typeof useFrischeAnmeldung>;

/** Noch einmal anmelden, ohne den Dialog und die Auswahl dahinter zu verlieren */
export function FrischAnmelden({ anmeldung, stand }: { anmeldung: FrischeAnmeldung; stand: Stand }) {
  const [password, setPassword] = useState("");
  const [zweiterFaktor, setZweiterFaktor] = useState(false);
  const { busy, notice, run } = useAction();
  const { form, error, check } = useSubmitCheck({ password: password === "" ? "Gib dein Passwort ein." : null });

  const anmelden = (weg: () => Promise<{ data?: unknown; error?: { code?: string; message?: string; status?: number } | null } | undefined>) =>
    void run(async () => {
      const antwort = await weg();
      if (antwort?.error) throw new Error(authFehlertext(antwort.error, "Anmeldung fehlgeschlagen."));
      if (antwort?.data && typeof antwort.data === "object" && "twoFactorRedirect" in antwort.data && antwort.data.twoFactorRedirect) {
        setPassword("");
        return setZweiterFaktor(true);
      }
      await anmeldung.fortsetzen();
    });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !check()) return;
    anmelden(() => authClient.signIn.email({ email: stand.email, password }));
  }

  if (zweiterFaktor) return <TwoFactorChallenge onSuccess={anmeldung.fortsetzen} onBack={() => setZweiterFaktor(false)} />;

  const mitPasswort = !stand.sso && !stand.nurPasskey;
  return (
    <form ref={form} noValidate onSubmit={onSubmit} aria-label="Noch einmal anmelden">
      <p style={{ marginBottom: 0 }}>
        Deine Anmeldung ist einige Minuten her. Bevor Geld hinausgeht, melde dich noch einmal an. Deine Auswahl bleibt, gesendet ist noch nichts.
      </p>
      {mitPasswort && (
        <Field label="Passwort" hint={`Für ${stand.email}`} error={error("password")}>
          {(control) => (
            <PasswortEingabe
              {...control}
              name="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoFocus
              autoComplete="current-password"
            />
          )}
        </Field>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions" style={{ flexWrap: "wrap" }}>
        <button type="button" className="btn" disabled={busy} onClick={anmeldung.abbrechen}>
          Zurück
        </button>
        {stand.sso ? (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => anmelden(async () => void (await erneuereSsoVonHand()))}>
            Mit {stand.sso} anmelden
          </button>
        ) : (
          <button type="button" className={mitPasswort ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => anmelden(() => authClient.signIn.passkey())}>
            Mit Passkey anmelden
          </button>
        )}
        {mitPasswort && (
          <button type="submit" className="btn btn-primary" disabled={busy}>
            Anmelden
          </button>
        )}
      </div>
    </form>
  );
}
