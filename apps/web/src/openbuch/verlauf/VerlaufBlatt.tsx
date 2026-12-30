import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { isDialogOpen } from "../../components/ConfirmDialog.tsx";
import { Icon } from "../../components/Icon.tsx";
import type { ActionMenuItem } from "../../components/MoreActionsMenu.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { fokusZurueck } from "../../lib/fokus-zurueck.ts";
import { useAction } from "../../lib/use-action.ts";
import { holeKontaktpflege } from "../../server/functions/kontaktpflege.ts";
import { useRecht } from "../rechte/use-recht.tsx";
import { type Kontaktpflege, KontaktVerlauf } from "./KontaktVerlauf.tsx";

/*
 * Verlauf des gewählten Kunden als Blatt neben dem Editor von Rechnung und Angebot, auch vor dem ersten Speichern. Es sperrt
 * den Editor nicht: Man liest links die Absprache und schreibt rechts weiter. Geöffnet wird es im Menü ⋯ oben oder in der
 * Leiste am Handy, deshalb liegt der Zustand außerhalb beider.
 */

const zustand = { offen: false, hoerer: new Set<() => void>() };
function setzeOffen(offen: boolean) {
  zustand.offen = offen;
  for (const melde of zustand.hoerer) melde();
}
const useOffen = () =>
  useSyncExternalStore(
    (melde) => {
      zustand.hoerer.add(melde);
      return () => zustand.hoerer.delete(melde);
    },
    () => zustand.offen,
    () => false,
  );

/** Punkt für das Menü des Editors; ohne Kunden und ohne Recht auf Kontakte gibt es keinen Verlauf */
export const verlaufPunkt = ({ contactId }: { contactId: string }, darf: boolean): ActionMenuItem[] =>
  darf && contactId ? [{ key: "verlauf", label: "Verlauf des Kunden", icon: "clock", onSelect: () => setzeOffen(true) }] : [];

export function VerlaufBlatt({ kontakt }: { kontakt: { id: string; name: string } | undefined }) {
  const offen = useOffen();
  const kontakte = useRecht("kontakte", "lesen");
  useEffect(() => () => setzeOffen(false), []);
  if (!offen || !kontakt || !kontakte) return null;
  return createPortal(<Blatt key={kontakt.id} kontakt={kontakt} />, document.body);
}

function Blatt({ kontakt }: { kontakt: { id: string; name: string } }) {
  const hole = useServerFn(holeKontaktpflege);
  const { notice, run } = useAction();
  const [pflege, setPflege] = useState<Kontaktpflege | null>(null);
  const kopf = useRef<HTMLHeadingElement>(null);
  const ausloeser = useRef<Element | null>(null);
  const { id } = kontakt;
  const lade = useCallback(async () => setPflege(await hole({ data: id })), [hole, id]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: einmal beim Öffnen; ein anderer Kunde setzt das Blatt neu auf (key)
  useEffect(() => {
    ausloeser.current = document.activeElement;
    kopf.current?.focus();
    void run(lade);
    const taste = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || isDialogOpen()) return;
      event.preventDefault();
      setzeOffen(false);
    };
    window.addEventListener("keydown", taste);
    return () => {
      window.removeEventListener("keydown", taste);
      if (ausloeser.current instanceof HTMLElement && document.activeElement === document.body) fokusZurueck(ausloeser.current, { preventScroll: true });
    };
  }, []);

  return (
    <aside className="verlauf-blatt" aria-labelledby="verlauf-blatt-titel">
      <header>
        <div>
          <h2 id="verlauf-blatt-titel" ref={kopf} tabIndex={-1}>
            {kontakt.name}
          </h2>
          <NewTabLink href={`/kontakte/${id}`} className="small">
            Kontakt öffnen
          </NewTabLink>
        </div>
        <button type="button" className="btn btn-ghost btn-icon" aria-label="Verlauf schließen" onClick={() => setzeOffen(false)}>
          <Icon name="close" size={16} />
        </button>
      </header>
      <div className="verlauf-blatt-inhalt">
        <NoticeBanner notice={notice} />
        {pflege ? <KontaktVerlauf kontakt={kontakt} pflege={pflege} onGeaendert={lade} imBlatt /> : !notice && <p className="muted">Verlauf lädt …</p>}
      </div>
    </aside>
  );
}
