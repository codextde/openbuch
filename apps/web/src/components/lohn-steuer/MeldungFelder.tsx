import { parseEuro } from "@haben/core";
import { type ReactNode, useState } from "react";
import type { FieldErrors } from "../../lib/use-submit-check.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import type { ElstamPerson } from "./elstam.ts";

/* Was eine An- oder Abmeldung bei den ELStAM braucht, für den Vermerk aus Mein ELSTER und das Senden über ERiC */

export type MeldungArt = "anmeldung" | "abmeldung";
type Feld = "gueltigAb" | "freibetrag";

export function useMeldung(person: ElstamPerson, art: MeldungArt) {
  const [gueltigAb, setGueltigAb] = useState(art === "anmeldung" ? person.eintritt : (person.austritt ?? ""));
  const [haupt, setHaupt] = useState(person.werte.steuerklasse !== 6);
  const [freibetrag, setFreibetrag] = useState("");
  const neben = art === "anmeldung" && !haupt;
  const betrag = freibetrag.trim() ? parseEuro(freibetrag) : 0;
  const tag = art === "anmeldung" ? "Wähle das Referenzdatum." : "Wähle den letzten Tag.";
  const zuFrueh = art === "anmeldung" ? "Das Referenzdatum liegt vor dem Eintritt." : "Der letzte Tag liegt vor dem Eintritt.";
  const fehler: FieldErrors<Feld> = {
    gueltigAb: gueltigAb ? (gueltigAb < person.eintritt ? zuFrueh : null) : tag,
    freibetrag: neben && (betrag === null || betrag < 0) ? "Trag den Betrag ein, etwa 1.200,00." : null,
  };
  const daten = art === "anmeldung" ? { art, gueltigAb, hauptarbeitgeber: haupt, freibetrag: neben ? (betrag ?? 0) : 0 } : { art, gueltigAb };
  return { person, art, gueltigAb, setGueltigAb, haupt, setHaupt, neben, freibetrag, setFreibetrag, fehler, daten };
}

/** `children`: das zweite Feld neben dem Tag */
export function MeldungFelder({
  meldung: m,
  error,
  children,
}: {
  meldung: ReturnType<typeof useMeldung>;
  error: (feld: Feld) => string | undefined;
  children?: ReactNode;
}) {
  const anmeldung = m.art === "anmeldung";
  return (
    <>
      {anmeldung && (
        <Field label="Arbeitgeber" hint="Nebenarbeitgeber heißt Steuerklasse VI. Die Person sagt dir, welcher Job der erste ist">
          {(control) => (
            <select {...control} value={m.haupt ? "haupt" : "neben"} onChange={(e) => m.setHaupt(e.target.value === "haupt")}>
              <option value="haupt">Hauptarbeitgeber</option>
              <option value="neben">Nebenarbeitgeber</option>
            </select>
          )}
        </Field>
      )}
      {m.neben && (
        <Field label="Freibetrag im Jahr in Euro (optional)" hint="Nur auf Wunsch der Person (§ 39a Abs. 1 Nr. 7 EStG)" error={error("freibetrag")}>
          {(control) => <input {...control} value={m.freibetrag} onChange={(e) => m.setFreibetrag(e.target.value)} inputMode="decimal" autoComplete="off" />}
        </Field>
      )}
      <div className="form-row cols-2">
        <Field
          label={anmeldung ? "Referenzdatum" : "Letzter Tag der Beschäftigung"}
          {...(anmeldung ? { hint: "Ab diesem Tag braucht die Firma die Merkmale" } : {})}
          error={error("gueltigAb")}
        >
          {(control) => <DatumFeld {...control} value={m.gueltigAb} min={m.person.eintritt} onChange={m.setGueltigAb} required />}
        </Field>
        {children}
      </div>
    </>
  );
}
