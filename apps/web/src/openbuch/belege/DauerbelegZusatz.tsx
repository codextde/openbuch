import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type ReactNode, useState } from "react";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { Field } from "../../components/Field.tsx";
import { Select } from "../../components/Select.tsx";
import type { useAction } from "../../lib/use-action.ts";
import { createVorlagenEigenbeleg, saveGleichBuchen } from "../../server/functions/openbuch-dauerbelege.ts";

type Aktion = Pick<ReturnType<typeof useAction>, "busy" | "run">;

/** Woher das Dokument eines neuen Dauerbelegs kommt; „beleg“ nur, wenn das Formular aus einem Beleg vorbelegt ist */
export type Dokument = "datei" | "beleg" | "spaeter" | "eigenbeleg";

/** Was ein neuer Dauerbeleg neben dem Formular braucht: woher das Dokument kommt und ob seine Belege gleich gebucht werden */
export function useNeuerDauerbeleg() {
  const [dokument, setDokument] = useState<Dokument>("datei");
  const [gleichBuchen, setGleichBuchen] = useState(false);
  return { dokument, setDokument, gleichBuchen, setGleichBuchen };
}

/** Text statt des Uploads; ohne einen lädt die Person die Datei hoch */
export function ohneUploadText(dokument: Dokument, beleg: { href: string; name: string } | null): ReactNode {
  if (dokument === "spaeter")
    return "Der Dauerbeleg bleibt ein Entwurf, bis du Vertrag oder Dauerrechnung ergänzt. Vorsteuer gibt es nur mit einem dieser Dokumente.";
  if (dokument === "eigenbeleg") return "OpenBuch schreibt einen Eigenbeleg. Damit ziehst du keine Vorsteuer ab.";
  if (dokument === "beleg" && beleg)
    return (
      <>
        <NewTabLink href={beleg.href}>{beleg.name}</NewTabLink> liegt dann an jedem Termin. Das geht nur, wenn sie für alle gilt, etwa als Dauerrechnung.
      </>
    );
  return undefined;
}

export function DokumentWahl({ wert, onChange, mitBeleg }: { wert: Dokument; onChange: (wert: Dokument) => void; mitBeleg: boolean }) {
  const wahl: { value: Dokument; label: string }[] = [
    { value: "datei", label: "Hochladen" },
    ...(mitBeleg ? [{ value: "beleg" as const, label: "Datei des Belegs" }] : []),
    { value: "spaeter", label: "Später ergänzen" },
    { value: "eigenbeleg", label: "Es gibt keins" },
  ];
  return (
    <Field label="Dokument" className="ek-halb">
      {(control) => <Select {...control} value={wert} options={wahl} onChange={(neu) => onChange(neu as Dokument)} />}
    </Field>
  );
}

/** Ob Belege aus diesem Dauerbeleg gleich gebucht werden */
export function GleichBuchenKarte({ an, busy, onChange }: { an: boolean; busy: boolean; onChange: (an: boolean) => void }) {
  return (
    <section className="card stack" aria-labelledby="gleich-buchen-heading">
      <h2 id="gleich-buchen-heading">Buchen</h2>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input type="checkbox" checked={an} disabled={busy} aria-describedby="gleich-buchen-hinweis" onChange={(e) => onChange(e.target.checked)} />
          Belege gleich buchen
        </label>
        <p id="gleich-buchen-hinweis" className="field-hint">
          {an
            ? "Jeder Beleg ist sofort gebucht und steht im Bankabgleich bereit. Hat die Bank zuletzt einen anderen Betrag abgebucht, bleibt der nächste zum Prüfen liegen."
            : "Jeder Beleg wartet unter „Zu prüfen“, bis du ihn buchst."}
        </p>
      </div>
    </section>
  );
}

/** Rechts neben einem gespeicherten Dauerbeleg: gleich buchen, und beim Entwurf der Eigenbeleg statt des Dokuments */
export function DauerbelegZusatz({
  vorlage,
  gleichBuchen,
  busy,
  run,
}: { vorlage: { id: string; status: string; sha256: string | null }; gleichBuchen: boolean } & Aktion) {
  const router = useRouter();
  const speichern = useServerFn(saveGleichBuchen);
  const eigenbeleg = useServerFn(createVorlagenEigenbeleg);
  const ausfuehren = (arbeit: () => Promise<unknown>, erfolg: string) =>
    void run(async () => {
      await arbeit();
      await router.invalidate({ sync: true });
    }, erfolg);
  return (
    <>
      {!vorlage.sha256 && vorlage.status !== "beendet" && (
        <section className="card stack" aria-labelledby="ohne-dokument-heading">
          <h2 id="ohne-dokument-heading">Dokument fehlt</h2>
          <p className="small muted" style={{ margin: 0 }}>
            Lade den Vertrag oder die Dauerrechnung im Formular hoch und wähle dann im Menü ⋯ „Fortsetzen“. Gibt es kein Dokument, schreibt OpenBuch einen
            Eigenbeleg; damit ziehst du keine Vorsteuer ab.
          </p>
          <div>
            <button
              type="button"
              className="btn"
              disabled={busy}
              onClick={() => ausfuehren(() => eigenbeleg({ data: vorlage.id }), "Eigenbeleg erstellt. Mit „Fortsetzen“ startet der Dauerbeleg.")}
            >
              Eigenbeleg erstellen
            </button>
          </div>
        </section>
      )}
      {vorlage.status !== "beendet" && (
        <GleichBuchenKarte
          an={gleichBuchen}
          busy={busy}
          onChange={(an) =>
            ausfuehren(() => speichern({ data: { id: vorlage.id, an } }), an ? "Neue Belege werden gleich gebucht." : "Neue Belege warten wieder zum Prüfen.")
          }
        />
      )}
    </>
  );
}
