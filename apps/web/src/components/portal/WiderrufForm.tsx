import { type FormEvent, useState } from "react";
import { type PortalFehler, portalSenden } from "../../lib/portal-senden.ts";
import type { PortalTexte } from "../../lib/portal-texte.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { Field } from "../Field.tsx";
import { EMAIL_MUSTER } from "./AnnahmeForm.tsx";

/**
 * Widerruf eines online geschlossenen Vertrags in zwei Schritten: „Vertrag widerrufen“, dann Name, Vertrag und E-Mail mit
 * „Widerruf bestätigen“ (§ 356a Abs. 1 bis 3 BGB). Weitere Angaben, etwa ein Grund, sind nicht nötig und werden nicht verlangt.
 */
export function WiderrufForm({
  token,
  vertrag,
  t,
  onFertig,
  onFehler,
}: {
  token: string;
  vertrag: string;
  t: PortalTexte;
  onFertig: (mail: "gesendet" | "fehler" | "keine") => void;
  onFehler: (fehler: PortalFehler) => void;
}) {
  const [offen, setOffen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [nurTeil, setNurTeil] = useState(false);
  const [umfang, setUmfang] = useState("");
  const [busy, setBusy] = useState(false);
  const { form, error, check } = useSubmitCheck({
    name: name.trim().length >= 2 ? null : t.nameFehlt,
    email: EMAIL_MUSTER.test(email.trim()) ? null : t.emailFehlt,
    umfang: nurTeil && !umfang.trim() ? t.widerrufTeilFehlt : null,
  });
  if (!offen) {
    return (
      <button type="button" className="btn" onClick={() => setOffen(true)}>
        {t.widerrufen}
      </button>
    );
  }
  const senden = async (event: FormEvent) => {
    event.preventDefault();
    if (!check()) return;
    setBusy(true);
    const antwort = await portalSenden<{ mail: "gesendet" | "fehler" | "keine" }>(token, "widerrufen", {
      name,
      email: email.trim(),
      umfang: nurTeil ? umfang : "",
    });
    if (antwort.ok) return onFertig(antwort.daten.mail);
    setBusy(false);
    onFehler(antwort.fehler);
  };
  return (
    <form className="card" noValidate ref={form} onSubmit={(e) => void senden(e)} aria-labelledby="widerrufen">
      <h2 id="widerrufen">{t.widerrufen}</h2>
      <p>{t.widerrufText}</p>
      <dl className="facts">
        <dt>{t.widerrufVertrag}</dt>
        <dd>{vertrag}</dd>
      </dl>
      <Field label={t.widerrufName} error={error("name")}>
        {(control) => <input {...control} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={120} />}
      </Field>
      <Field label={t.widerrufEmail} error={error("email")}>
        {(control) => <input {...control} type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" maxLength={200} />}
      </Field>
      <label className="checkbox">
        <input type="checkbox" checked={nurTeil} onChange={(e) => setNurTeil(e.target.checked)} />
        <span>{t.widerrufTeil}</span>
      </label>
      {nurTeil && (
        <Field label={t.widerrufTeilFeld} error={error("umfang")}>
          {(control) => <textarea {...control} rows={2} maxLength={500} value={umfang} onChange={(e) => setUmfang(e.target.value)} />}
        </Field>
      )}
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {t.widerrufBestaetigen}
        </button>
        <button type="button" className="btn" onClick={() => setOffen(false)}>
          {t.zurueck}
        </button>
      </div>
    </form>
  );
}
