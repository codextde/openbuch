import { type FormEvent, useState } from "react";
import { type PortalFehler, portalSenden } from "../../lib/portal-senden.ts";
import type { PortalTexte } from "../../lib/portal-texte.ts";
import { Field } from "../Field.tsx";

/** Ablehnen mit freiwilligem Grund; erst nach dem Aufklappen, damit niemand aus Versehen ablehnt */
export function AblehnenForm({
  token,
  t,
  onFertig,
  onFehler,
}: {
  token: string;
  t: PortalTexte;
  onFertig: () => void;
  onFehler: (fehler: PortalFehler) => void;
}) {
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  const [busy, setBusy] = useState(false);
  if (!offen) {
    return (
      <button type="button" className="btn portal-leise" onClick={() => setOffen(true)}>
        {t.ablehnen}
      </button>
    );
  }
  const senden = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    const antwort = await portalSenden(token, "ablehnen", { grund });
    if (antwort.ok) return onFertig();
    setBusy(false);
    onFehler(antwort.fehler);
  };
  return (
    <form className="card" noValidate onSubmit={(e) => void senden(e)} aria-labelledby="ablehnen">
      <h2 id="ablehnen">{t.ablehnenTitel}</h2>
      <Field label={t.grund}>{(control) => <textarea {...control} rows={3} maxLength={1000} value={grund} onChange={(e) => setGrund(e.target.value)} />}</Field>
      <div className="actions">
        <button type="submit" className="btn btn-danger" disabled={busy}>
          {t.ablehnen}
        </button>
        <button type="button" className="btn" onClick={() => setOffen(false)}>
          {t.zurueck}
        </button>
      </div>
    </form>
  );
}
