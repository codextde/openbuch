import { useEffect, useSyncExternalStore } from "react";
import { abonnierePrivat, liesPrivat, privatMoeglich, setzePrivat, verdeckeLaufend } from "../lib/privatmodus.ts";
import { ariaKuerzel } from "../lib/tastatur.ts";
import { PRIVAT_GRUPPE, PRIVAT_KUERZEL } from "../lib/tastenkuerzel.ts";
import { useTastenkuerzel } from "../lib/use-tastenkuerzel.ts";
import { Icon } from "./Icon.tsx";
import { NavTip } from "./NavMenu.tsx";

const nie = () => () => undefined;

/** Knopf mit Auge neben der Suche: blendet alle Beträge aus, bis zum nächsten Druck und nur auf diesem Gerät */
export function PrivatSchalter() {
  const moeglich = useSyncExternalStore(nie, privatMoeglich, () => false);
  const an = useSyncExternalStore(abonnierePrivat, liesPrivat, () => false);
  useEffect(() => (an ? verdeckeLaufend() : undefined), [an]);
  useTastenkuerzel(PRIVAT_GRUPPE, { umschalten: () => setzePrivat(!liesPrivat()) }, { aktiv: moeglich });
  if (!moeglich) return null;
  const text = an ? "Beträge zeigen" : "Beträge ausblenden";
  return (
    <button
      type="button"
      className="btn btn-icon nav-privat nav-tip-anker"
      aria-pressed={an}
      aria-label="Beträge ausblenden"
      aria-keyshortcuts={ariaKuerzel(PRIVAT_KUERZEL)}
      onClick={() => setzePrivat(!an)}
    >
      <Icon name={an ? "eye-off" : "eye"} size={18} />
      <NavTip>{text}</NavTip>
    </button>
  );
}
