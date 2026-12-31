import { useServerFn } from "@tanstack/react-start";
import type { Detail } from "../../routes/_app/-bank-daten.ts";
import { beantworteAutomatikFn } from "../../server/functions/bank-automatik.ts";
import { useIstInhaber } from "../rechte/use-recht.tsx";

/** Nach der dritten eindeutigen Zuordnung von Hand: einmal je Konto anbieten, dass OpenBuch sie übernimmt. Den Haken setzt nur ein Inhaber */
export function AutomatikAngebot({ angebot, busy, run }: { angebot: Detail["automatikAngebot"]; busy: boolean; run: (work: () => Promise<unknown>) => void }) {
  const antworten = useServerFn(beantworteAutomatikFn);
  const inhaber = useIstInhaber();
  if (!angebot || !inhaber) return null;
  const antwort = (einschalten: boolean) => run(() => antworten({ data: { bankAccountId: angebot.bankAccountId, einschalten } }));
  return (
    <section className="beleg-dazu small" aria-label="Automatisch zuordnen">
      <p style={{ margin: 0 }}>
        {angebot.anzahl} eindeutige Zahlungen hast du auf „{angebot.konto}“ selbst zugeordnet. OpenBuch kann das ohne Klick, wenn der Betrag und die
        Rechnungsnummer oder die Referenz deiner Überweisung genau passen. Alles andere bleibt ein Vorschlag.
      </p>
      <div className="beleg-dazu-knoepfe">
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => antwort(true)}>
          Einschalten
        </button>
        <button type="button" className="btn btn-sm" disabled={busy} onClick={() => antwort(false)}>
          Nein, danke
        </button>
      </div>
    </section>
  );
}
