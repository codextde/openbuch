/*
 * Name einer Person in Teilen (Anrede, Titel, Vorname, Nachname), am Kontakt und am Ansprechpartner. Der Anzeigename in
 * `name` bleibt das führende Feld für Listen, Suche und E-Rechnung (BT-44, BT-56) und entsteht aus den Teilen.
 */

export interface Personenname {
  /** Frau, Herr, Familie oder frei; leer = keine */
  anrede: string;
  titel: string;
  vorname: string;
  nachname: string;
}

export const MAX_ANREDE = 25;
export const ANREDE_VORSCHLAEGE = ["Frau", "Herr", "Familie"] as const;
export const LEERER_PERSONENNAME: Personenname = { anrede: "", titel: "", vorname: "", nachname: "" };

export type Belegsprache = "de" | "en";

const verbinden = (...teile: string[]) =>
  teile
    .map((teil) => teil.trim().replace(/\s+/g, " "))
    .filter(Boolean)
    .join(" ");

/** Diese beiden stehen nur im Anschriftfeld und in der Briefanrede; jede andere Anrede („Familie“) gehört zum Namen */
const nurAnschrift = (anrede: string) => /^(frau|herrn?)$/i.test(anrede.trim());

export const istPersonenname = (person: Personenname | null | undefined): person is Personenname =>
  !!person && verbinden(person.vorname, person.nachname) !== "";

/** „Dr. Erika Muster“, „Familie Muster“; leer ohne Vor- und Nachname */
export function anzeigename(person: Personenname): string {
  if (!istPersonenname(person)) return "";
  return verbinden(nurAnschrift(person.anrede) ? "" : person.anrede, person.titel, person.vorname, person.nachname);
}

const ENGLISCH: Record<string, string> = { frau: "Ms", herr: "Mr", herrn: "Mr" };

/** Zusatz vor dem Namen im Anschriftfeld: „Frau“, „Herrn“ (Akkusativ, wie im Brief üblich), englisch „Ms“, „Mr“; sonst leer */
export function anschriftAnrede(person: Personenname | null | undefined, sprache: Belegsprache = "de"): string {
  if (!istPersonenname(person) || !nurAnschrift(person.anrede)) return "";
  const anrede = person.anrede.trim().toLowerCase();
  if (sprache === "en") return ENGLISCH[anrede] ?? "";
  return anrede === "frau" ? "Frau" : "Herrn";
}

/** Briefanrede aus der gewählten Anrede und dem Nachnamen; ohne beides leer, dann gilt die übliche Vorgabe „Guten Tag“ */
export function briefanrede(person: Personenname | null | undefined, sprache: Belegsprache = "de"): string {
  if (!istPersonenname(person) || !person.nachname.trim()) return "";
  const anrede = person.anrede.trim().toLowerCase();
  const name = verbinden(person.titel, person.nachname);
  if (sprache === "en") {
    if (anrede === "familie") return verbinden("Dear", person.nachname, "family");
    return ENGLISCH[anrede] ? verbinden("Dear", person.titel || ENGLISCH[anrede], person.nachname) : "";
  }
  if (anrede === "frau") return `Sehr geehrte Frau ${name}`;
  if (anrede === "herr" || anrede === "herrn") return `Sehr geehrter Herr ${name}`;
  if (anrede === "familie") return `Sehr geehrte Familie ${name}`;
  return "";
}

/** Hinterlegte Anrede, sonst die aus den Teilen des Namens; leer, wenn es keine gibt */
export const anredeText = (wer: { anrede?: string; person?: Personenname | null } | null | undefined, sprache: Belegsprache = "de") =>
  wer?.anrede?.trim() || briefanrede(wer?.person, sprache);

const TITEL = /^(dr|prof|dipl|mag|ing)\b.*\.?$/i;
/** Teile, die zum Nachnamen gehören: „Anna von der Heide“ */
const NAMENSZUSATZ = new Set(["von", "van", "vom", "zu", "zum", "zur", "de", "del", "della", "der", "den", "di", "da", "dos", "du", "la", "le", "ten", "ter"]);

/**
 * Vorschlag für die Aufteilung eines Namens in einem Feld; gespeichert wird sie erst, wenn jemand sie bestätigt.
 * „Muster, Erika“ am Komma, sonst gehört das letzte Wort samt Namenszusatz zum Nachnamen.
 */
export function nameAufteilen(name: string): Personenname {
  const woerter = name.trim().split(/\s+/).filter(Boolean);
  const erste = woerter[0]?.toLowerCase() ?? "";
  const anrede = erste === "frau" ? "Frau" : erste === "herr" || erste === "herrn" ? "Herr" : erste === "familie" ? "Familie" : "";
  const ohneAnrede = anrede ? woerter.slice(1) : woerter;
  const ersterName = ohneAnrede.findIndex((wort) => !TITEL.test(wort));
  const titel = ohneAnrede.slice(0, Math.max(ersterName, 0)).join(" ");
  const rest = ohneAnrede.slice(Math.max(ersterName, 0)).join(" ");
  if (rest.includes(",")) {
    const [nachname = "", vorname = ""] = rest.split(",", 2).map((teil) => teil.trim());
    return { anrede, titel, vorname, nachname };
  }
  const teile = rest.split(" ").filter(Boolean);
  const zusatz = teile.findIndex((wort, i) => i > 0 && i < teile.length - 1 && NAMENSZUSATZ.has(wort.toLowerCase()));
  const ab = zusatz > 0 ? zusatz : teile.length - 1;
  if (anrede === "Familie" || teile.length === 1) return { anrede, titel, vorname: "", nachname: rest };
  return { anrede, titel, vorname: teile.slice(0, ab).join(" "), nachname: teile.slice(ab).join(" ") };
}
