import type { LayoutDocumentType, LetterheadDesign, LetterheadDesignInput } from "@haben/core";
import type { LayoutHints } from "../../components/LayoutHint.tsx";
import { RandFelder } from "../../components/RandFelder.tsx";
import type { BlattFelderProps } from "./BlattZahlFeld.tsx";
import { BriefpapierRaender } from "./BriefpapierFelder.tsx";
import { Gruppe, vorgabeFuer, weichtAb } from "./Gruppe.tsx";
import { RAND_ZAHLEN } from "./use-blatt-pruefung.ts";

/** Alle Ränder des Blatts, mit und ohne Briefpapier: links und rechts auf jeder Seite, oben und unten je für die erste und die folgenden */
export function RaenderGruppe({
  design,
  onChange,
  randFehler,
  blattFehler,
  disabled,
  hints,
  art,
}: {
  design: LetterheadDesign;
  onChange: (input: LetterheadDesignInput) => void;
  randFehler: Parameters<typeof RandFelder>[0]["error"];
  blattFehler: BlattFelderProps["error"];
  disabled: boolean;
  hints?: LayoutHints | undefined;
  /** Belegart der Vorschau */
  art?: LayoutDocumentType;
}) {
  const geaendert = design.backgroundMarginLeft !== null || design.backgroundMarginRight !== null || weichtAb(design.blatt, RAND_ZAHLEN);
  return (
    <Gruppe
      titel="Ränder"
      geaendert={geaendert}
      disabled={disabled}
      onReset={() => onChange({ backgroundMarginLeft: null, backgroundMarginRight: null, blatt: vorgabeFuer(RAND_ZAHLEN) })}
    >
      <RandFelder design={design} onChange={onChange} error={randFehler} hints={hints} disabled={disabled} {...(art ? { art } : {})} />
      <BriefpapierRaender blatt={design.blatt} onChange={(teil) => onChange({ blatt: teil })} error={blattFehler} disabled={disabled} />
    </Gruppe>
  );
}
