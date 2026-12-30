import { Optionsfelder } from "../Optionsfelder.tsx";

/* Ob der bisherige Betrag eines korrigierten Monats schon bezahlt ist, wenn OpenBuch keine Zahlung kennt (docs/lohn-korrektur.md) */

export type AltStand = "offen" | "bezahlt" | null;

export const ALT_UNGEKLAERT = "Sag dazu, ob der alte Betrag schon bezahlt ist. Sonst überweist du doppelt oder gar nicht.";
/** Angabe für den Server; ohne Frage oder Antwort bleibt sie weg */
export const altBezahlt = (gefragt: boolean, wahl: AltStand) => (gefragt && wahl !== null ? { altBezahlt: wahl === "bezahlt" } : {});

export function AltBezahlt(props: { label: string; wahl: AltStand; onWahl: (w: AltStand) => void; fehler: string | undefined }) {
  return (
    <Optionsfelder<"offen" | "bezahlt">
      label={props.label}
      options={[
        { value: "bezahlt", label: "Schon bezahlt" },
        { value: "offen", label: "Noch nicht bezahlt" },
      ]}
      value={props.wahl}
      onChange={props.onWahl}
      error={props.fehler}
    />
  );
}
