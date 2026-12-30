import type { BelegEmpfaenger } from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { kontaktAusEmpfaenger } from "../../lib/empfaenger.ts";
import { useAction } from "../../lib/use-action.ts";
import { useRecht } from "../../openbuch/rechte/use-recht.tsx";
import { ordneBelegZu } from "../../server/functions/kontakte.ts";
import { NewContactDialog } from "../NewContactDialog.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Am festgeschriebenen Beleg eines Einmalkunden: aus dem Empfänger einen Kontakt machen, dem der Beleg ab dann gehört */
export function AlsKontaktSpeichern({ art, id, empfaenger }: { art: "rechnung" | "angebot"; id: string; empfaenger: BelegEmpfaenger }) {
  const router = useRouter();
  const zuordnen = useServerFn(ordneBelegZu);
  const { busy, notice, run } = useAction();
  const [name, setName] = useState<string | null>(null);
  const pflegt = useRecht("kontakte");
  const uebernehmen = (contactId: string) =>
    void run(async () => {
      await zuordnen({ data: { art, id, contactId } });
      await router.invalidate({ sync: true });
    });
  if (!pflegt) return null;
  return (
    <section className="card stack" aria-labelledby="einmalkunde">
      <h2 id="einmalkunde">Kunde ohne Kontakt</h2>
      <p className="small muted" style={{ margin: 0 }}>
        {empfaenger.name} steht nur auf {art === "rechnung" ? "dieser Rechnung" : "diesem Angebot"}; der Beleg zählt zur Laufkundschaft. Speicherst du den
        Kunden als Kontakt, gehört der Beleg zu ihm; sein Inhalt bleibt gleich.
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn" disabled={busy} onClick={() => setName(empfaenger.name)}>
          Als Kontakt speichern
        </button>
      </div>
      <NewContactDialog
        rolle="kunde"
        name={name}
        prefill={kontaktAusEmpfaenger(empfaenger)}
        onSaved={(saved) => uebernehmen(saved.id)}
        onPickExisting={uebernehmen}
        onClose={() => setName(null)}
      />
    </section>
  );
}
