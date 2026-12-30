import { Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect } from "react";
import { Icon } from "../../components/Icon.tsx";
import { NavTip } from "../../components/NavMenu.tsx";
import { suggestPasskeyName } from "../../lib/passkey-name.ts";
import { schalteGeraetEin, zaehleUngelesene } from "../../server/functions/benachrichtigungen.ts";
import { useIntern } from "../rechte/use-recht.tsx";
import { gemerktesAbo, meldeGeraetAb, uebernimmFrueheres } from "./geraet.ts";
import { setzeUngelesen, useUngelesen } from "./ungelesen.ts";

/** So oft fragt eine offene Seite nach; wer sie in den Vordergrund holt, sieht den Stand sofort */
const ABSTAND_MS = 120_000;

/** Glocke neben der Suche mit der Zahl der ungelesenen Benachrichtigungen; sie führt zu deren Seite. Nur für Zugänge der Firma */
export const Glocke = () => (useIntern() ? <GlockeMitZahl /> : null);

/** Mitteilungen enden mit der Sitzung: Ist hier wieder jemand angemeldet, hängt das Gerät sich an die neue */
function useGeraetErneuern() {
  const ein = useServerFn(schalteGeraetEin);
  useEffect(() => {
    void (async () => {
      const gemerkt = await gemerktesAbo();
      if (!gemerkt) return;
      const { fuer, wo, abo } = gemerkt;
      const { person, an } = await ein({ data: { abo: { ...abo, geraet: suggestPasskeyName() }, fuer, wo } });
      if (person === null) await meldeGeraetAb();
      else if (an && wo === "frueher") uebernimmFrueheres(person);
    })().catch(() => undefined);
  }, [ein]);
}

function GlockeMitZahl() {
  useGeraetErneuern();
  const zaehle = useServerFn(zaehleUngelesene);
  const anzahl = useUngelesen();
  useEffect(() => {
    const frage = () => {
      if (document.visibilityState !== "visible") return;
      // Ohne Netz oder Sitzung bleibt die alte Zahl stehen; die Seite selbst meldet beides
      zaehle()
        .then(({ ungelesen }) => setzeUngelesen(ungelesen))
        .catch(() => undefined);
    };
    frage();
    const takt = setInterval(frage, ABSTAND_MS);
    document.addEventListener("visibilitychange", frage);
    return () => {
      clearInterval(takt);
      document.removeEventListener("visibilitychange", frage);
    };
  }, [zaehle]);
  const text = anzahl === 0 ? "Benachrichtigungen" : `Benachrichtigungen, ${anzahl} ungelesen`;
  return (
    <Link to="/benachrichtigungen" className="btn btn-icon nav-privat nav-glocke nav-tip-anker" aria-label={text}>
      <Icon name="bell" size={18} />
      {anzahl > 0 && (
        <span className="nav-glocke-zahl" aria-hidden="true">
          {anzahl > 99 ? "99+" : anzahl}
        </span>
      )}
      <NavTip>{text}</NavTip>
    </Link>
  );
}
