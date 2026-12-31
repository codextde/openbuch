import {
  belegeMitRandspalte,
  LAYOUT_DOCUMENT_TYPES,
  type LayoutDocumentType,
  type LetterheadDesign,
  type LetterheadDesignInput,
  type LogoAnschrift,
  type LogoPosition,
} from "@haben/core";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { layoutHint, layoutHintId, LayoutHintText, type LayoutHints } from "../../components/LayoutHint.tsx";
import { Segmented } from "../../components/Segmented.tsx";

type Stelle = LogoPosition | LogoAnschrift;

const STELLEN: { value: Stelle; label: string; name: string }[] = [
  { value: "links", label: "Links", name: "Links" },
  { value: "mitte", label: "Mitte", name: "Mitte" },
  { value: "rechts", label: "Rechts", name: "Rechts" },
  { value: "neben", label: "Neben Anschrift", name: "Rechts neben der Anschrift" },
  { value: "unter", label: "Unter Anschrift", name: "Links unter der Anschrift" },
];

/** Kennt ein Layout die Stellen an der Anschrift nicht, steht das Logo oben auf derselben Seite */
const ERSATZ: Record<LogoAnschrift, LogoPosition> = { neben: "rechts", unter: "links" };

const HINWEISE = ["logoPosition", "logoMitte", "logoStellen", "logoAnschrift"];

/** Stelle des Logos: oben links, mittig oder rechts, neben oder unter dem Anschriftfeld */
export function LogoStelle({
  design,
  onChange,
  hints,
  logoStellen,
  art,
}: {
  design: LetterheadDesign;
  onChange: (input: LetterheadDesignInput) => void;
  hints?: LayoutHints | undefined;
  /** Stellen oben, die das Layout der Vorschau erlaubt; die anderen sind aus */
  logoStellen?: readonly LogoPosition[] | undefined;
  /** Belegart der Vorschau; ohne sie zählen alle Belegarten */
  art?: LayoutDocumentType | undefined;
}) {
  const hint = (option: string) => layoutHint(hints, option);
  const arten = art ? [art] : LAYOUT_DOCUMENT_TYPES;
  const mitRandspalte = belegeMitRandspalte(design).filter((type) => arten.includes(type));
  const aus = (stelle: Stelle): boolean => {
    if (stelle === "neben" || stelle === "unter") return Boolean(hint("logoAnschrift")?.aus) || mitRandspalte.length === arten.length;
    return (
      (stelle === "mitte" && Boolean(hint("logoMitte")?.aus)) ||
      Boolean(hint("logoStellen")?.stellen?.includes(stelle)) ||
      (logoStellen !== undefined && !logoStellen.includes(stelle))
    );
  };
  return (
    <FieldGroup
      label="Stelle"
      hint={mitRandspalte.length > 0 ? "Steht der Fuß in der Randspalte (Elegant, Atelier), bleibt das Logo oben statt an der Anschrift." : undefined}
    >
      <Segmented
        label="Stelle des Logos"
        options={STELLEN}
        value={design.blatt.logoAnschrift ?? design.logoPosition}
        onChange={(stelle) =>
          onChange(
            stelle === "neben" || stelle === "unter"
              ? { logoPosition: ERSATZ[stelle], blatt: { logoAnschrift: stelle } }
              : { logoPosition: stelle, blatt: { logoAnschrift: null } },
          )
        }
        disabled={hint("logoPosition")?.aus}
        disabledValues={STELLEN.map(({ value }) => value).filter(aus)}
        describedBy={
          HINWEISE.map((option) => layoutHintId(option, hint(option)))
            .filter(Boolean)
            .join(" ") || undefined
        }
      />
    </FieldGroup>
  );
}

/** Hinweise eigener Layouts zu den Stellen; stehen unter der Zeile mit Größe und Stelle */
export function LogoStelleHinweise({ hints }: { hints?: LayoutHints | undefined }) {
  return HINWEISE.map((option) => <LayoutHintText key={option} option={option} hint={layoutHint(hints, option)} />);
}
