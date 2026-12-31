import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { fehlerFelder } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { datumFehler, useSubmitCheck } from "../../lib/use-submit-check.ts";
import { type getAmazonEinkauf, saveAmazonEinkauf } from "../../server/functions/amazon-einkauf.ts";

export type EinkaufDaten = Awaited<ReturnType<typeof getAmazonEinkauf>>;

const SCHLUESSEL = [
  { name: "clientId", label: "Client-ID", art: "text" },
  { name: "clientSecret", label: "Client-Secret", art: "password" },
  { name: "refreshToken", label: "Refresh-Token", art: "password" },
] as const;

/** Zugang zu Amazon Business; der Server prüft neue Schlüssel, bevor er sie speichert */
export function ZugangFormular({ daten, onFertig }: { daten: EinkaufDaten; onFertig: () => void }) {
  const router = useRouter();
  const speichern = useServerFn(saveAmazonEinkauf);
  const { busy, notice, run } = useAction();
  const { zugang, heute } = daten;
  const [ab, setAb] = useState(zugang?.ab ?? `${heute.slice(0, 7)}-01`);
  const [contactId, setContactId] = useState(zugang?.contactId ?? "");
  const [vomServer, setVomServer] = useState<{ felder: readonly string[]; text: string }>({ felder: [], text: "" });
  const { form, error, check } = useSubmitCheck({ ab: datumFehler(ab, "2020-01-01", heute) });
  const fehler = (feld: string): string | undefined => (vomServer.felder[0] === feld ? vomServer.text : undefined);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!check()) return;
    const formular = new FormData(event.currentTarget);
    const wert = (name: string) => String(formular.get(name) ?? "");
    setVomServer({ felder: [], text: "" });
    void run(async () => {
      try {
        await speichern({
          data: { clientId: wert("clientId"), clientSecret: wert("clientSecret"), refreshToken: wert("refreshToken"), ab, contactId: contactId || null },
        });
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
    <form ref={form} onSubmit={onSubmit} noValidate aria-label="Amazon Business verbinden">
      <p className="small muted" style={{ margin: 0 }}>
        Dafür brauchst du eine eigene Registrierung als Entwickler bei Amazon Business.{" "}
        <NewTabLink href="https://docs.business.amazon.com/docs/step-1-authorize-your-amazon-business-api-apps">Anleitung von Amazon</NewTabLink>
      </p>
      {SCHLUESSEL.map(({ name, label, art }) => (
        <Field key={name} label={zugang?.verbunden ? `${label} (leer lassen zum Behalten)` : label} error={fehler(name)}>
          {(control) => (
            <input
              {...control}
              name={name}
              type={art}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={name === "refreshToken" ? 2000 : 300}
            />
          )}
        </Field>
      ))}
      <Field label="Einkäufe ab" hint="Nimm den ersten Tag, dessen Rechnungen dir noch fehlen" error={error("ab") ?? fehler("ab")}>
        {(control) => <DatumFeld {...control} name="ab" required max={heute} value={ab} onChange={setAb} />}
      </Field>
      <Field label="Lieferant" hint="Auf der Rechnung steht oft ein Händler vom Marktplatz, nicht Amazon" error={fehler("contactId")}>
        {(control) => (
          <select {...control} name="contactId" value={contactId} onChange={(event) => setContactId(event.target.value)}>
            <option value="">Verkäufer laut Amazon</option>
            {daten.lieferanten.map((l) => (
              <option key={l.id} value={l.id}>
                Immer {l.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={onFertig}>
          Abbrechen
        </button>
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Prüfe …" : "Prüfen und speichern"}
        </button>
      </div>
    </form>
  );
}
