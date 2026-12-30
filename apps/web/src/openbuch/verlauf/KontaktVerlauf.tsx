import { useLocation } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useEffect, useState } from "react";
import { AddButton } from "../../components/AddButton.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { VerlassenNachfragen } from "../../components/VerlassenNachfragen.tsx";
import { nachPruefung } from "../../lib/felder-pruefen.ts";
import { useAction } from "../../lib/use-action.ts";
import { useFokusNachSperre } from "../../lib/use-fokus-nach-sperre.ts";
import { saveContactNote } from "../../server/functions/contact-notes.ts";
import type { holeKontaktpflege } from "../../server/functions/kontaktpflege.ts";
import { AufgabeDialog } from "../aufgaben/AufgabeDialog.tsx";
import { useIntern, useRecht } from "../rechte/use-recht.tsx";
import { DateienAblegen } from "../unterlagen/DateienAblegen.tsx";
import { useAblage } from "../unterlagen/use-ablage.ts";
import { AufgabenListe } from "../aufgaben/AufgabenListe.tsx";
import { Vorschlaege } from "../aufgaben/Vorschlaege.tsx";
import { MAX_NOTIZ } from "./EintragDialoge.tsx";
import { useVerlauf } from "./use-verlauf.ts";
import { Zeitleiste } from "./Zeitleiste.tsx";

export type Kontaktpflege = Awaited<ReturnType<typeof holeKontaktpflege>>;

/** Anker der Notizen; ein Treffer der Schnellsuche in einer Notiz öffnet sie darüber (lib/befehlspalette.ts) */
export const NOTIZEN_ANKER = "notizen";

interface KontaktVerlaufProps {
  kontakt: { id: string; name: string };
  pflege: Kontaktpflege;
  /** Holt den neuen Stand; danach kommt `pflege` neu herein */
  onGeaendert: () => Promise<unknown>;
  /** Das Seitenblatt im Editor steht schon in einem Formular mit eigener Rückfrage beim Verlassen */
  imBlatt?: boolean;
}

/** Verlauf eines Kontakts: oben schreiben, darunter was zu tun ist, dann alles, was war */
export function KontaktVerlauf({ kontakt, pflege, onGeaendert, imBlatt = false }: KontaktVerlaufProps) {
  const { verlauf, aufgaben, vorschlaege, tags, ich, heute } = pflege;
  const intern = useIntern();
  const schreibt = useRecht("kontakte");
  const stand = useVerlauf(kontakt.id, verlauf);
  const [neueAufgabe, setNeueAufgabe] = useState(false);
  const { auswahl, waehle } = stand;
  const angesprungen = useLocation({ select: (location) => !imBlatt && location.hash === NOTIZEN_ANKER });
  // Erst im Browser: Der Server kennt den Anker nicht
  // biome-ignore lint/correctness/useExhaustiveDependencies: nur der Sprung auf den Anker wählt die Notizen, nicht jede neue Auswahl
  useEffect(() => {
    if (angesprungen) waehle({ ...auswahl, gruppe: "notizen" });
  }, [angesprungen]);
  return (
    <div className="stack">
      {schreibt && <NeueNotiz contactId={kontakt.id} heute={pflege.heute} onGeaendert={onGeaendert} imBlatt={imBlatt} />}
      {intern && (
        <section className="stack-klein" aria-labelledby={`zu-tun-${kontakt.id}`}>
          <div className="aufgaben-kopf">
            <h3 id={`zu-tun-${kontakt.id}`}>Zu tun</h3>
            <AddButton onClick={() => setNeueAufgabe(true)}>Aufgabe</AddButton>
          </div>
          {aufgaben.length === 0 && vorschlaege.length === 0 && <p className="small muted">Nichts offen.</p>}
          <AufgabenListe aufgaben={aufgaben} heute={heute} ohne="kontakt" onGeaendert={onGeaendert} />
          <Vorschlaege vorschlaege={vorschlaege} heute={heute} onGeaendert={onGeaendert} />
        </section>
      )}
      <Zeitleiste kontakt={kontakt} ich={ich} tags={tags} stand={stand} onGeaendert={onGeaendert} />
      {neueAufgabe && <AufgabeDialog aufgabe={null} vorgabe={{ kontakt }} onClose={() => setNeueAufgabe(false)} onGespeichert={onGeaendert} />}
    </div>
  );
}

function NeueNotiz({ contactId, heute, onGeaendert, imBlatt }: { contactId: string; heute: string; onGeaendert: () => Promise<unknown>; imBlatt: boolean }) {
  const { busy, notice, setNotice, run } = useAction();
  const speichere = useServerFn(saveContactNote);
  const [text, setText] = useState("");
  const ablage = useAblage(contactId, heute, onGeaendert);
  // Scheitert das Speichern, kommt der Fokus auf den gesperrten Knopf zurück
  useFokusNachSperre(busy);
  function absenden(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void run(async () => {
      await speichere({ data: { contactId, text } });
      setText("");
      await onGeaendert();
    }).then((ok) => ok && setNotice({ tone: "ok", text: "Notiz gespeichert.", fokus: true }));
  }
  return (
    // post: Abgeschickt, bevor das JavaScript geladen ist, stünde der Text sonst in der Adresse
    <form noValidate method="post" onSubmit={nachPruefung(absenden)} aria-label="Neue Notiz">
      <VerlassenNachfragen geaendert={text.trim() !== ""} aus={imBlatt} />
      <fieldset className="fieldset-plain stack-klein" disabled={busy}>
        <Field label="Neue Notiz">
          {(control) => (
            <textarea
              {...control}
              name="text"
              required
              rows={2}
              maxLength={MAX_NOTIZ}
              value={text}
              placeholder="Was war los, was ist abgesprochen?"
              onChange={(e) => setText(e.target.value)}
            />
          )}
        </Field>
        <NoticeBanner notice={notice ?? ablage.notice} />
        <div className="actions">
          <DateienAblegen ablage={ablage}>Datei ablegen</DateienAblegen>
          <button type="submit" className={imBlatt ? "btn" : "btn btn-primary"}>
            Notiz speichern
          </button>
        </div>
      </fieldset>
    </form>
  );
}
