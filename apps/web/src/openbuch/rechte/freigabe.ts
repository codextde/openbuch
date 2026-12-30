import { type Bereich, isBereich, type Rechte, reicht, type Stufe, wirksameRechte } from "./bereiche.ts";
import { darf, type Rolle, type Zugriff } from "../../lib/rollen.ts";

/*
 * Entscheidung für eine Server Function, API-Route oder Seite: Reicht die Rolle wie bisher, oder ein Recht aus ihrem Bereich?
 * Rein und ohne Datenbank. Die Bereiche stehen in server/rechte/funktionen.json, server/rechte/routen.json und seiten.ts.
 *
 * Eine Angabe ist eines der festen Wörter oder eine Liste von Bereichen, durch Leerzeichen getrennt; einer davon reicht:
 *   "bank"                 GET verlangt „lesen“, alles andere „bearbeiten“
 *   "belege:lesen"         verlangt immer nur „lesen“, etwa eine Vorschau per POST
 *   "steuern+elster"       verlangt beide Rechte
 */

/**
 * „inhaber“: nur Inhaber. „alle-rechte“: lesend jeder Zugang mit mindestens einem Recht, für Hilfsdaten ohne eigenen
 * Bereich. „konto“: jeder angemeldete Zugang für sein eigenes Konto. „oeffentlich“: ohne Anmeldung.
 */
export const FESTE_ANGABEN = ["inhaber", "alle-rechte", "konto", "oeffentlich"] as const;

export const RECHT_FEHLT = "Dafür fehlt deinem Zugang das Recht. Ein Inhaber kann es dir geben.";

interface Bedingung {
  bereich: Bereich;
  fest?: Stufe;
}

/** Zerlegt eine Angabe; null bei einem unbekannten Wort, dann zählt nur die Rolle */
export function angabeLesen(angabe: string): readonly (readonly Bedingung[])[] | null {
  const gruppen = angabe.split(" ").map((gruppe) =>
    gruppe.split("+").map((teil) => {
      const [bereich, fest, ...rest] = teil.split(":");
      const gueltig = isBereich(bereich) && rest.length === 0 && (fest === undefined || fest === "lesen" || fest === "bearbeiten");
      return gueltig ? ({ bereich, fest: fest as Stufe | undefined } satisfies Bedingung) : null;
    }),
  );
  return gruppen.every((gruppe): gruppe is { bereich: Bereich; fest: Stufe | undefined }[] => gruppe.every((teil) => teil !== null)) ? gruppen : null;
}

/** Wie der Handler das Konto sieht: seine Ansicht der Daten, und ob er im Nur-Lesen-Rahmen läuft */
export interface Freigabe {
  ansicht: Rolle;
  nurLesen: boolean;
}

/** Die Stufe, mit der das Konto die Anfrage stellen darf, oder null */
function stufeAus(konto: { role: Rolle; rechte?: Rechte }, angabe: string | undefined, verlangt: Stufe): Stufe | null {
  if (angabe === undefined) return null;
  if (angabe === "alle-rechte") return Object.keys(konto.rechte ?? {}).length > 0 && verlangt === "lesen" ? "lesen" : null;
  if ((FESTE_ANGABEN as readonly string[]).includes(angabe)) return null;
  const rechte = wirksameRechte(konto.role, konto.rechte ?? {});
  const erfuellt = (angabeLesen(angabe) ?? []).filter((gruppe) => gruppe.every(({ bereich, fest }) => reicht(rechte, bereich, fest ?? verlangt)));
  if (erfuellt.length === 0) return null;
  return erfuellt.some((gruppe) => gruppe.every(({ bereich }) => rechte[bereich] === "bearbeiten")) ? "bearbeiten" : "lesen";
}

/**
 * `angabe` fehlt bei einer Funktion, die niemand eingetragen hat: Dann zählt nur die Rolle, sie bleibt also beim Inhaber.
 * Wer in einem Bereich bearbeitet, sieht dort dasselbe wie der Inhaber. Wer nur liest, bekommt den Nur-Lesen-Rahmen.
 */
export function freigeben(konto: { role: Rolle; rechte?: Rechte }, zugriff: Zugriff, angabe: string | undefined, verlangt: Stufe): Freigabe | null {
  if (konto.role === "inhaber") return { ansicht: "inhaber", nurLesen: false };
  if (angabe === "konto") return { ansicht: konto.role, nurLesen: false };
  const stufe = stufeAus(konto, angabe, verlangt);
  if (stufe === "bearbeiten") return { ansicht: "inhaber", nurLesen: false };
  if (darf(konto.role, zugriff)) return { ansicht: konto.role, nurLesen: konto.role === "steuerberatung" };
  if (stufe === "lesen") return { ansicht: zugriff === "lesen" ? "steuerberatung" : "inhaber", nurLesen: true };
  return null;
}
