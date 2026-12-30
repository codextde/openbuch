import { useRouterState } from "@tanstack/react-router";
import { Icon } from "../../components/Icon.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { hilfeAdresse, hilfeSeiteZu } from "./ziele.ts";

/** Im Fuß der Navigation: die Hilfe zu der Seite, die gerade offen ist (ziele.ts) */
export function HilfeLink() {
  const ziel = useRouterState({
    select: ({ location }) => hilfeSeiteZu(location.pathname, typeof location.search.bereich === "string" ? location.search.bereich : undefined),
  });
  return (
    <NewTabLink href={hilfeAdresse(ziel ?? "index")} className="nav-link nav-foot-link">
      <Icon name="docs" />
      Hilfe zu dieser Seite
    </NewTabLink>
  );
}
