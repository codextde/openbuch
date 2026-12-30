import { amountError, type Cents, formatDecimal, parseEuro } from "@haben/core";
import { Field } from "../../components/Field.tsx";
import type { speichereBenachrichtigungWahl } from "../../server/functions/benachrichtigungen.ts";

type Wahl = Parameters<typeof speichereBenachrichtigungWahl>[0]["data"];
type Grenze = "eingangAb" | "ausgangAb" | "standUnter";
export type GrenzenText = Record<Grenze, string>;

const FELDER = [
  { grenze: "eingangAb", label: "Zahlungseingang ab", hint: "In Euro; leer heißt jeder." },
  { grenze: "ausgangAb", label: "Abbuchung ab", hint: "In Euro; leer heißt jede." },
  { grenze: "standUnter", label: "Kontostand unter", hint: "In Euro; leer heißt nie." },
] as const satisfies readonly { grenze: Grenze; label: string; hint: string }[];

const HOECHSTENS: Cents = 1_000_000_000_00;

export const grenzenText = ({ eingangAb, ausgangAb, standUnter }: Pick<Wahl, Grenze>): GrenzenText => ({
  eingangAb: eingangAb === 0 ? "" : formatDecimal(eingangAb),
  ausgangAb: ausgangAb === 0 ? "" : formatDecimal(ausgangAb),
  standUnter: standUnter === null ? "" : formatDecimal(standUnter),
});

/** Leer gilt; nur der Kontostand darf ins Minus, wer einen Dispo nutzt */
export function grenzeFehler(grenze: Grenze, wert: string): string | null {
  if (wert.trim() === "") return null;
  const betrag = parseEuro(wert);
  const stimmt = betrag !== null && Math.abs(betrag) <= HOECHSTENS && (betrag >= 0 || grenze === "standUnter");
  return stimmt ? null : amountError(grenze === "standUnter" ? "den Betrag" : "einen Betrag ab 0 €", 100_000, { optional: true });
}

export const grenzenAus = (text: GrenzenText) => ({
  eingangAb: parseEuro(text.eingangAb) ?? 0,
  ausgangAb: parseEuro(text.ausgangAb) ?? 0,
  standUnter: parseEuro(text.standUnter),
});

/** Ab welchen Beträgen sich eine Benachrichtigung lohnt */
export function GeldFelder({
  text,
  onText,
  fehler,
}: {
  text: GrenzenText;
  onText: (neu: GrenzenText) => void;
  fehler: (grenze: Grenze) => string | undefined;
}) {
  return (
    <div className="wahl-betraege">
      {FELDER.map(({ grenze, label, hint }) => (
        <Field key={grenze} label={label} hint={hint} error={fehler(grenze)}>
          {(control) => (
            <input
              {...control}
              name={grenze}
              inputMode="decimal"
              className="num"
              value={text[grenze]}
              onChange={(e) => onText({ ...text, [grenze]: e.target.value })}
            />
          )}
        </Field>
      ))}
    </div>
  );
}
