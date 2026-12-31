import { BESCHAEFTIGUNGSARTEN, type Beschaeftigungsart } from "@haben/core";
import { useState, type FormEvent, type ReactNode } from "react";
import { useSubmitCheck } from "../lib/use-submit-check.ts";
import { type AbschnittProps, Beschaeftigung, KrankenPflege, Lohnsteuermerkmale, Meldedaten, Person } from "./MitarbeiterAbschnitte.tsx";
import { WeiterePersonendaten } from "./lohn/MitarbeiterZusatz.tsx";
import { Fahrraeder } from "./lohn/Fahrraeder.tsx";
import { Vertraege } from "./lohn/Vertraege.tsx";
import { MitarbeiterDienstwagen } from "./MitarbeiterDienstwagen.tsx";
import { auswerten, type MitarbeiterFeld, type MitarbeiterWerte, texte } from "./mitarbeiter-pruefung.ts";

/*
 * Stammdaten eines Mitarbeiters für die Lohnabrechnung. Felder, die zur Beschäftigungsart nicht gehören, bleiben ausgeblendet
 * und behalten ihren Wert. Ungültige Angaben meldet useSubmitCheck am Feld (#1277, DESIGN.md, Gesperrte Knöpfe). Der
 * Abschnitt Dienstwagen steht im Minijob nur da, wenn einer eingetragen ist, damit er sich entfernen lässt.
 */

/** Felder des Dienstwagens: Hat eines einen Fehler, bekommt der Abschnitt keinen gelesenen Wert und rechnet nichts vor */
const DIENSTWAGEN_FELDER = [
  "dienstwagenListenpreis",
  "dienstwagenKm",
  "dienstwagenAb",
  "dienstwagenBis",
  "dienstwagenAnschaffung",
  "dienstwagenKosten",
] as const satisfies readonly MitarbeiterFeld[];

/**
 * Arten der Beschäftigung, die es in der Rechtsform gibt: einen Gesellschafter-Geschäftsführer nur in GmbH und UG, im
 * Einzelunternehmen ist der Lohn des Inhabers eine Entnahme. Eine schon gespeicherte Art bleibt wählbar.
 */
export function beschaeftigungsartenFor(gesellschaft: boolean, current?: Beschaeftigungsart): Beschaeftigungsart[] {
  return (Object.keys(BESCHAEFTIGUNGSARTEN) as Beschaeftigungsart[]).filter((art) => art !== "ggf" || gesellschaft || art === current);
}

export function MitarbeiterForm({
  initial,
  arten,
  kassen,
  kurzfristigVorher = [],
  submitLabel,
  busy,
  stand = "",
  vorKnopf,
  onSubmit,
}: {
  initial: MitarbeiterWerte;
  arten: readonly Beschaeftigungsart[];
  kassen: AbschnittProps["kassen"];
  kurzfristigVorher?: AbschnittProps["kurzfristigVorher"];
  submitLabel: string;
  busy: boolean;
  /** Ändert er sich, zeigt das Formular wieder `initial`, etwa nach dem Speichern einer Änderung, die erst später gilt */
  stand?: string;
  /** Abschnitt über dem Knopf, etwa ab wann die Änderungen gelten */
  vorKnopf?: (werte: MitarbeiterWerte) => ReactNode;
  onSubmit: (werte: MitarbeiterWerte) => void;
}) {
  const [w, setW] = useState(initial);
  const [t, setT] = useState(() => texte(initial));
  const [geladen, setGeladen] = useState(stand);
  if (stand !== geladen) {
    setGeladen(stand);
    setW(initial);
    setT(texte(initial));
  }
  const { werte, fehler } = auswerten(w, t);
  const pruefung = useSubmitCheck(fehler);
  const abschnitt: AbschnittProps = {
    w,
    gelesen: werte,
    set: (key, value) => setW((alt) => ({ ...alt, [key]: value })),
    text: (key) => ({ value: t[key], onChange: (e) => setT((alt) => ({ ...alt, [key]: e.target.value })) }),
    feld: (key) => ({ value: w[key], onChange: (e) => setW((alt) => ({ ...alt, [key]: e.target.value })) }),
    error: pruefung.error,
    kassen,
    kurzfristigVorher,
  };

  function absenden(event: FormEvent) {
    event.preventDefault();
    if (pruefung.check()) onSubmit(werte);
  }

  return (
    <form ref={pruefung.form} noValidate onSubmit={absenden} aria-label="Stammdaten des Mitarbeiters" className="card form-card">
      <Person {...abschnitt} />
      <WeiterePersonendaten {...abschnitt} />
      <Beschaeftigung {...abschnitt} arten={arten} />
      {(w.art !== "minijob" || w.dienstwagen !== null) && (
        <MitarbeiterDienstwagen {...abschnitt} gelesen={DIENSTWAGEN_FELDER.some((feld) => fehler[feld]) ? null : werte.dienstwagen} />
      )}
      <Fahrraeder {...abschnitt} />
      <Vertraege {...abschnitt} />
      <Lohnsteuermerkmale {...abschnitt} />
      <KrankenPflege {...abschnitt} />
      {w.art !== "ggf" && <Meldedaten {...abschnitt} />}
      {vorKnopf?.(werte)}
      <div className="actions form-footer">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {submitLabel}
        </button>
      </div>
    </form>
  );
}
