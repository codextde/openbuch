import { NewTabLink } from "../components/NewTabLink.tsx";

export const QUELLCODE = "https://github.com/codextde/openbuch";

/** Die Zusatzbestimmung aus NOTICE (AGPL § 7b) verlangt diese Nennung überall, wo das Original Autor und Quellcode zeigt */
export function Herkunft() {
  return (
    <p className="openbuch-herkunft">
      Basiert auf <NewTabLink href="https://github.com/Speicherstadt/haben">Haben by Tristan Teufel</NewTabLink>
    </p>
  );
}
