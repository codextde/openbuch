import type { BackgroundPages, LetterheadDesign, LetterheadDesignInput } from "@haben/core";
import { FieldGroup } from "../../components/FieldGroup.tsx";
import { Segmented } from "../../components/Segmented.tsx";
import { type BlattFelderProps, BlattZahlFeld } from "./BlattZahlFeld.tsx";

type Seitenwahl = BackgroundPages | "zweite";

const SEITEN: { value: Seitenwahl; label: string; name: string }[] = [
  { value: "erste", label: "Erste Seite", name: "Nur auf der ersten Seite" },
  { value: "alle", label: "Alle Seiten", name: "Auf allen Seiten" },
  { value: "zweite", label: "Eigene Folgeseite", name: "Folgeseiten auf Seite 2 der Datei" },
];

/** Auf welchen Seiten das Briefpapier liegt; ein PDF mit zwei Seiten kann eine eigene für die Folgeseiten haben */
export function BriefpapierSeiten({
  design,
  onChange,
  seiten,
  disabled,
  describedBy,
}: {
  design: LetterheadDesign;
  onChange: (input: LetterheadDesignInput) => void;
  /** Seiten der Datei; ein Bild hat eine */
  seiten: number;
  disabled?: boolean | undefined;
  describedBy?: string | undefined;
}) {
  const wahl: Seitenwahl = design.blatt.zweiteSeite && seiten > 1 ? "zweite" : design.backgroundPages;
  return (
    <FieldGroup
      label="Seiten mit Briefpapier"
      hint={seiten > 1 ? "Eigene Folgeseite: Ab dem zweiten Blatt liegt Seite 2 deiner Datei unter dem Text." : undefined}
    >
      <Segmented
        label="Seiten mit Briefpapier"
        options={SEITEN.filter(({ value }) => value !== "zweite" || seiten > 1)}
        value={wahl}
        onChange={(neu) =>
          onChange({
            ...(neu === "zweite" ? {} : { backgroundPages: neu }),
            blatt: { zweiteSeite: neu === "zweite" },
          })
        }
        disabled={disabled}
        describedBy={describedBy}
      />
    </FieldGroup>
  );
}

/** Ränder oben und unten neben dem Briefpapier; die erste Seite hat eigene, weil sie Anschrift und meist mehr Aufdruck trägt */
export function BriefpapierRaender(felder: BlattFelderProps) {
  return (
    <div className="rand-felder blatt-raender">
      <FieldGroup label="Erste Seite">
        <div className="rand-felder-paar">
          <BlattZahlFeld {...felder} feld="textAb" label="Text ab" />
          <BlattZahlFeld {...felder} feld="randUnten" label="Rand unten" />
        </div>
      </FieldGroup>
      <FieldGroup label="Folgeseiten" hint="Braucht die Fußzeile mehr Platz, wird der Rand unten größer.">
        <div className="rand-felder-paar">
          <BlattZahlFeld {...felder} feld="randObenFolge" label="Rand oben" />
          <BlattZahlFeld {...felder} feld="randUntenFolge" label="Rand unten" hinweis="Leer wie auf der ersten Seite" />
        </div>
      </FieldGroup>
    </div>
  );
}
