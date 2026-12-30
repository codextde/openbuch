import { type AnchorHTMLAttributes, type ReactNode, useContext } from "react";
import { FirmenPfad } from "../openbuch/firmen/pfad-kontext.ts";

export const HINWEIS = " (öffnet in neuem Tab)";

type NewTabLinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "target" | "rel" | "children"> & { href: string; children: ReactNode };

/** Der neue Tab erfährt nicht, woher er kommt: Die Firma muss in der Adresse stehen */
export const eigeneAdresse = (href: string, firmenPfad: string): string => (/^\/(?!\/|f\/|firmen(?:\/|$))/.test(href) ? firmenPfad + href : href);

/**
 * Link, der in einem neuen Tab öffnet. Der Screenreader liest „(öffnet in neuem Tab)“ mit, sichtbar bleibt nur der Text
 * (DESIGN.md, Barrierefreiheit). `noopener noreferrer`: Die neue Seite erreicht Haben nicht über `window.opener` und erfährt die
 * Adresse nicht. Ein Symbol wie `external` setzt die Stelle selbst in `children`. Außerhalb dieser Datei verbietet
 * `scripts/links/neuer-tab-nur-ueber-baustein.grit` ein eigenes `target="_blank"`.
 */
export function NewTabLink({ children, "aria-label": name, ...props }: NewTabLinkProps) {
  const firmenPfad = useContext(FirmenPfad);
  // Ein eigener Name (aria-label) verdeckt den Inhalt: Dann gehört der Zusatz an den Namen
  return (
    // biome-ignore lint/plugin: der eine Ort für target="_blank"
    <a
      {...props}
      href={eigeneAdresse(props.href, firmenPfad)}
      aria-label={name === undefined ? undefined : `${name}${HINWEIS}`}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <span className="visually-hidden">{HINWEIS}</span>
    </a>
  );
}
