import { Link } from "@tanstack/react-router";
import { useId, useRef, useSyncExternalStore } from "react";
import { Icon } from "../../components/Icon.tsx";
import { useRecht } from "../rechte/use-recht.tsx";
import { abonniereLinkshand, istLinkshand } from "./linkshand.ts";

/** Übersicht und Listen; auf Formularen und Einzelansichten stünde er im Weg */
const SEITEN = new Set(["/", "/angebote", "/auftragsbestaetigungen", "/lieferscheine", "/rechnungen", "/kontakte", "/artikel", "/belege", "/bank", "/fristen"]);

/** Der Knopf für den Daumen am Handy: Rechnung, Angebot, Beleg oder Kontakt anlegen */
export function PlusKnopf({ pfad }: { pfad: string }) {
  const id = useId();
  const menue = useRef<HTMLDivElement>(null);
  const links = useSyncExternalStore(abonniereLinkshand, istLinkshand, () => false);
  const [verkauf, belege, kontakte] = [useRecht("verkauf"), useRecht("belege"), useRecht("kontakte")];
  if (!SEITEN.has(pfad.replace(/(.)\/$/, "$1")) || !(verkauf || belege || kontakte)) return null;
  const zu = () => menue.current?.hidePopover();
  return (
    <div className={`plus-knopf${links ? " plus-links" : ""}`}>
      <button type="button" className="btn btn-primary plus-oeffnen" popoverTarget={id} aria-label="Neu anlegen">
        <Icon name="plus" size={24} />
      </button>
      <div ref={menue} id={id} popover="auto" className="plus-menue">
        <nav aria-label="Neu anlegen" onClick={zu}>
          {verkauf && (
            <>
              <Link to="/rechnungen/neu">
                <Icon name="invoice" /> Rechnung
              </Link>
              <Link to="/angebote/neu">
                <Icon name="quote" /> Angebot
              </Link>
            </>
          )}
          {belege && (
            <Link to="/belege/scannen">
              <Icon name="camera" /> Beleg scannen
            </Link>
          )}
          {kontakte && (
            <Link to="/kontakte/neu">
              <Icon name="contacts" /> Kontakt
            </Link>
          )}
        </nav>
      </div>
    </div>
  );
}
