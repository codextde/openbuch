import { type FormEvent, useState, useSyncExternalStore } from "react";
import type { PortalSeite } from "../../lib/kundenportal.ts";
import { portalSenden } from "../../lib/portal-senden.ts";
import { browserSprache, portalTexte } from "../../lib/portal-texte.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { Field } from "../Field.tsx";
import { RechtlicheLinks } from "./PortalFuss.tsx";

const nieAendern = () => () => {};

/** Sprache des Browsers; beim Rendern auf dem Server Deutsch, damit das Hydrieren passt */
export const useBrowserSprache = () =>
  useSyncExternalStore(
    nieAendern,
    () => browserSprache(navigator.languages),
    () => "de" as const,
  );

/** Frage nach Postleitzahl oder Einmalcode. Sie steht für jeden Link gleich da, auch für einen, den es nicht gibt */
export function PortalZugang({ token, seite }: { token: string; seite: Extract<PortalSeite, { art: "zu" }> }) {
  const t = portalTexte(useBrowserSprache());
  const [eingabe, setEingabe] = useState("");
  const [busy, setBusy] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [gesendet, setGesendet] = useState(false);
  const mitCode = seite.frage === "code";
  const { form, error, check } = useSubmitCheck({ eingabe: eingabe.trim() ? null : mitCode ? t.codeFehlt : t.plzFehlt });

  const oeffnen = async (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    setBusy(true);
    setMeldung(null);
    const antwort = await portalSenden(token, "oeffnen", { eingabe });
    if (antwort.ok) return location.reload();
    setBusy(false);
    setMeldung(antwort.fehler === "abgelaufen" ? t.abgelaufenText : t.fehler[antwort.fehler]);
  };

  const code = async () => {
    setBusy(true);
    setMeldung(null);
    const antwort = await portalSenden(token, "code", {});
    setBusy(false);
    if (antwort.ok) setGesendet(true);
    else setMeldung(antwort.fehler === "abgelaufen" ? t.abgelaufenText : t.fehler[antwort.fehler]);
  };

  return (
    <main className="portal portal-schmal">
      <form className="card" noValidate ref={form} onSubmit={(e) => void oeffnen(e)}>
        <h1>{t.zugangTitel}</h1>
        <p>{mitCode ? t.codeText : t.plzText}</p>
        {gesendet && (
          <p className="banner banner-info" role="status">
            {t.codeGesendet}
          </p>
        )}
        {(!mitCode || gesendet) && (
          <Field label={mitCode ? t.code : t.plz} error={error("eingabe")}>
            {(control) => (
              <input
                {...control}
                value={eingabe}
                onChange={(e) => setEingabe(e.target.value)}
                autoComplete={mitCode ? "one-time-code" : "postal-code"}
                inputMode={mitCode ? "numeric" : "text"}
                maxLength={mitCode ? 12 : 20}
              />
            )}
          </Field>
        )}
        {meldung && (
          <p className="banner banner-danger" role="alert">
            {meldung}
          </p>
        )}
        <div className="actions">
          {(!mitCode || gesendet) && (
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {t.oeffnen}
            </button>
          )}
          {mitCode && (
            <button type="button" className={gesendet ? "btn" : "btn btn-primary"} disabled={busy} onClick={() => void code()}>
              {gesendet ? t.codeErneut : t.codeSenden}
            </button>
          )}
        </div>
      </form>
      <RechtlicheLinks impressum={seite.impressum} datenschutz={seite.datenschutz} t={t} />
    </main>
  );
}

export function PortalAbgelaufen() {
  const t = portalTexte(useBrowserSprache());
  return (
    <main className="portal portal-schmal">
      <section className="card">
        <h1>{t.abgelaufenTitel}</h1>
        <p>{t.abgelaufenText}</p>
      </section>
    </main>
  );
}
