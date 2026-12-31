import { type ReactNode, useRef } from "react";
import { type Blatt, DEFAULT_BLATT } from "@haben/core";

/** Ob eines dieser Felder von der Vorgabe abweicht; Listen und Bereiche vergleicht es dem Inhalt nach */
export const weichtAb = (blatt: Blatt, felder: readonly (keyof Blatt)[]): boolean =>
  felder.some((feld) => JSON.stringify(blatt[feld]) !== JSON.stringify(DEFAULT_BLATT[feld]));

export const vorgabeFuer = (felder: readonly (keyof Blatt)[]): Partial<Blatt> => Object.fromEntries(felder.map((feld) => [feld, DEFAULT_BLATT[feld]]));

/** Abschnitt der Gestaltung mit „Zurücksetzen“, sobald darin etwas von der Vorgabe abweicht; gespeichert wird wie jede andere Änderung */
export function Gruppe({
  titel,
  geaendert,
  onReset,
  disabled,
  describedBy,
  className,
  children,
}: {
  titel: string;
  geaendert: boolean;
  onReset: () => void;
  disabled?: boolean | undefined;
  describedBy?: string | undefined;
  className?: string | undefined;
  children: ReactNode;
}) {
  const kopf = useRef<HTMLHeadingElement>(null);
  return (
    <section className={className} aria-describedby={describedBy}>
      <div className="gestaltung-gruppe">
        <h3 ref={kopf} tabIndex={-1}>
          {titel}
        </h3>
        {geaendert && (
          <button
            type="button"
            className="btn btn-sm"
            aria-label={`${titel} zurücksetzen`}
            disabled={disabled}
            onClick={() => {
              // Der Knopf verschwindet mit dem Klick (DESIGN.md: Der Fokus geht nicht verloren)
              kopf.current?.focus();
              onReset();
            }}
          >
            Zurücksetzen
          </button>
        )}
      </div>
      {children}
    </section>
  );
}
