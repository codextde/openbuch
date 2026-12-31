import { activeFooterColumns, type Blatt, type BlattInput, type LetterheadDesign, type LetterheadDesignInput } from "@haben/core";
import type { LayoutHints } from "../../components/LayoutHint.tsx";
import { BlattFelder } from "./BlattFelder.tsx";
import { type BlattFelderProps, BlattZahlFeld } from "./BlattZahlFeld.tsx";

/** Ob eine Teileingabe etwas am gespeicherten Blatt ändert; Listen und Namen vergleicht sie dem Inhalt nach */
export function blattGeaendert(gespeichert: Blatt, aenderung: BlattInput | undefined): boolean {
  return Object.entries(aenderung ?? {}).some(([key, wert]) => JSON.stringify(wert) !== JSON.stringify(gespeichert[key as keyof Blatt]));
}

interface Entwurf {
  design: LetterheadDesign;
  set: (input: LetterheadDesignInput) => void;
}

/** Die Feinheiten des Blatts am Entwurf der Gestaltung, neben der Vorschau und in den Einstellungen */
export function BlattAbschnitte({
  draft,
  ...rest
}: Pick<BlattFelderProps, "error" | "disabled"> & { draft: Entwurf; positions?: boolean; hints?: LayoutHints | undefined }) {
  const eigeneFusszeile = activeFooterColumns(draft.design) !== null;
  return <BlattFelder blatt={draft.design.blatt} onChange={(teil) => draft.set({ blatt: teil })} eigeneFusszeile={eigeneFusszeile} {...rest} />;
}

/** Eigene Größe des Logos in Prozent neben S, M und L */
export function LogoGroesse({
  design,
  onChange,
  ...rest
}: Pick<BlattFelderProps, "error" | "disabled"> & { design: LetterheadDesign; onChange: (input: LetterheadDesignInput) => void }) {
  return (
    <div className="logo-groesse">
      <BlattZahlFeld
        feld="logoProzent"
        label="Eigene Größe"
        hinweis={"30 bis 133\u00a0%, leer S, M oder L; M sind 100\u00a0%"}
        blatt={design.blatt}
        onChange={(teil) => onChange({ blatt: teil })}
        {...rest}
      />
    </div>
  );
}
