/*
 * Kontakte aus dem Telefonbuch: eine vCard-Datei (Version 2.1, 3.0 oder 4.0, wie sie iPhone, Android und Outlook schreiben)
 * oder die Kontaktauswahl des Browsers. Gelesen wird im Browser; zum Server gehen nur die Karten, die jemand übernimmt.
 */

export interface Adresskarte {
  firma: string;
  titel: string;
  vorname: string;
  nachname: string;
  funktion: string;
  emails: string[];
  telefone: { nummer: string; zweck: "arbeit" | "mobil" | "privat" | "fax" }[];
  webseiten: string[];
  adresszusatz: string;
  strasse: string;
  plz: string;
  ort: string;
  /** Zweistelliger Ländercode, leer ohne Angabe */
  land: string;
}

export const KARTEN_MAX = 2_000;
/** Mit Fotos wird eine Datei schnell groß; gelesen werden sie nicht */
export const VCARD_MAX_BYTES = 50 * 1024 * 1024;

const leer = (): Adresskarte => ({
  firma: "",
  titel: "",
  vorname: "",
  nachname: "",
  funktion: "",
  emails: [],
  telefone: [],
  webseiten: [],
  adresszusatz: "",
  strasse: "",
  plz: "",
  ort: "",
  land: "",
});

export const kartenName = ({ firma, titel, vorname, nachname }: Adresskarte): string => firma || [titel, vorname, nachname].filter(Boolean).join(" ");

/** Am letzten Leerzeichen getrennt wie in der Ausgabe (modules/carddav/vcard.ts), „Muster, Erika“ am Komma */
function teileNamen(name: string): Pick<Adresskarte, "vorname" | "nachname"> {
  const [vorKomma = "", nachKomma] = name.split(",", 2);
  if (nachKomma !== undefined) return { nachname: vorKomma.trim(), vorname: nachKomma.trim() };
  const woerter = name.trim().split(/\s+/);
  const nachname = woerter.pop() ?? "";
  return { nachname, vorname: woerter.join(" ") };
}

const LAENDER = [
  "DE",
  "AT",
  "CH",
  "LI",
  "LU",
  "BE",
  "NL",
  "FR",
  "IT",
  "ES",
  "PT",
  "DK",
  "SE",
  "NO",
  "FI",
  "PL",
  "CZ",
  "SK",
  "HU",
  "SI",
  "HR",
  "RO",
  "BG",
  "GR",
  "IE",
  "GB",
  "US",
  "CA",
  "TR",
  "UA",
];

/** Ländercode aus Code oder Namen auf Deutsch, Englisch oder in der Landessprache */
export function landCode(angabe: string): string {
  const wert = angabe.trim();
  if (/^[a-z]{2}$/i.test(wert)) return wert.toUpperCase();
  const gesucht = wert.toLocaleLowerCase("de");
  if (!gesucht) return "";
  return LAENDER.find((code) => ["de", "en", code.toLowerCase()].some((sprache) => name(sprache, code) === gesucht)) ?? "";
}

function name(sprache: string, code: string): string | undefined {
  try {
    return new Intl.DisplayNames([sprache], { type: "region" }).of(code)?.toLocaleLowerCase("de");
  } catch {
    return undefined;
  }
}

interface Zeile {
  feld: string;
  typen: Set<string>;
  parameter: Map<string, string>;
  wert: string;
}

/** Fortsetzungszeilen zusammenfügen: mit Leerraum am Anfang (RFC 6350, 3.2) oder nach „=“ in quoted-printable (vCard 2.1) */
function zeilen(text: string): string[] {
  const ganze: string[] = [];
  for (const zeile of text.split(/\r\n|\r|\n/)) {
    const letzte = ganze.at(-1);
    if (letzte !== undefined && /^[ \t]/.test(zeile)) ganze[ganze.length - 1] = letzte + zeile.slice(1);
    else if (letzte?.endsWith("=") && /QUOTED-PRINTABLE/i.test(letzte.split(":", 1)[0]!)) ganze[ganze.length - 1] = letzte.slice(0, -1) + zeile;
    else ganze.push(zeile);
  }
  return ganze;
}

function quotedPrintable(wert: string, zeichensatz: string): string {
  const bytes = Uint8Array.from(
    wert.replace(/=([0-9A-F]{2})/gi, (_, hex: string) => String.fromCharCode(Number.parseInt(hex, 16))),
    (zeichen) => zeichen.charCodeAt(0),
  );
  try {
    return new TextDecoder(zeichensatz).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

function lies(zeile: string): Zeile | null {
  // Ein Doppelpunkt in Anführungszeichen gehört zum Parameter
  const [, kopf, wert] = /^((?:[^":]|"[^"]*")+):(.*)$/s.exec(zeile) ?? [];
  if (kopf === undefined || wert === undefined) return null;
  const [name = "", ...angaben] = kopf.match(/(?:[^";]|"[^"]*")+/g) ?? [];
  const parameter = new Map<string, string>();
  const typen = new Set<string>();
  for (const angabe of angaben) {
    const [schluessel = "", inhalt] = angabe.split("=", 2);
    // vCard 2.1 schreibt den Typ ohne „TYPE=“
    if (inhalt === undefined) typen.add(schluessel.toUpperCase());
    else if (schluessel.toUpperCase() === "TYPE") for (const typ of inhalt.replaceAll('"', "").split(",")) typen.add(typ.trim().toUpperCase());
    else parameter.set(schluessel.toUpperCase(), inhalt.replaceAll('"', ""));
  }
  const kodiert = parameter.get("ENCODING")?.toUpperCase() === "QUOTED-PRINTABLE" || typen.has("QUOTED-PRINTABLE");
  // „item1.EMAIL“: iPhone und Mac gruppieren so ihre Beschriftungen
  return {
    feld: name.replace(/^[\w-]+\./, "").toUpperCase(),
    typen,
    parameter,
    wert: kodiert ? quotedPrintable(wert, parameter.get("CHARSET") ?? "utf-8") : wert,
  };
}

const ohneMaske = (wert: string) =>
  wert
    .replace(/\\([nN\\;,])/g, (_, zeichen: string) => (zeichen.toLowerCase() === "n" ? "\n" : zeichen))
    .replace(/\s*\n\s*/g, ", ")
    .trim();

/** Teile eines zusammengesetzten Werts; ein maskiertes Semikolon trennt nicht */
const teile = (wert: string) => (wert.match(/(?:\\.|[^\\;])*(?:;|$)/gs) ?? []).map((teil) => ohneMaske(teil.replace(/;$/, "")));

function zweck(typen: Set<string>): Adresskarte["telefone"][number]["zweck"] {
  if (typen.has("FAX")) return "fax";
  if (typen.has("CELL") || typen.has("IPHONE")) return "mobil";
  return typen.has("HOME") ? "privat" : "arbeit";
}

const FELDER: Record<string, (karte: Adresskarte, zeile: Zeile) => void> = {
  N: (karte, { wert }) => {
    const [nachname = "", vorname = "", weitere = "", titel = ""] = teile(wert);
    Object.assign(karte, { nachname, vorname: [vorname, weitere].filter(Boolean).join(" "), titel });
  },
  ORG: (karte, { wert }) => {
    karte.firma ||= teile(wert)[0] ?? "";
  },
  TITLE: (karte, { wert }) => {
    karte.funktion ||= ohneMaske(wert);
  },
  EMAIL: (karte, { wert }) => void karte.emails.push(ohneMaske(wert).replace(/^mailto:/i, "")),
  TEL: (karte, { wert, typen }) => void karte.telefone.push({ nummer: ohneMaske(wert).replace(/^tel:/i, ""), zweck: zweck(typen) }),
  URL: (karte, { wert }) => void karte.webseiten.push(wert.trim()),
  ADR: (karte, { wert }) => {
    if (karte.strasse || karte.ort) return;
    const [postfach = "", zusatz = "", strasse = "", ort = "", , plz = "", land = ""] = teile(wert);
    Object.assign(karte, { adresszusatz: zusatz, strasse: strasse || postfach, ort, plz, land: landCode(land) });
  },
};

const eindeutig = (werte: string[]) => [...new Set(werte.map((wert) => wert.trim()).filter(Boolean))];

function fertig(karte: Adresskarte, anzeige: string, alsFirma: boolean): Adresskarte | null {
  // Als Firma gekennzeichnet (iPhone, Mac): Der Name gehört zur Firma, nicht zu einer Person darin
  if (alsFirma && karte.firma) Object.assign(karte, { vorname: "", nachname: "", titel: "" });
  if (!karte.firma && !karte.nachname && !karte.vorname) Object.assign(karte, teileNamen(anzeige));
  if (!karte.nachname && karte.vorname) Object.assign(karte, { nachname: karte.vorname, vorname: "" });
  if (!kartenName(karte)) return null;
  const nummern = new Set<string>();
  return {
    ...karte,
    emails: eindeutig(karte.emails),
    webseiten: eindeutig(karte.webseiten),
    telefone: karte.telefone.filter(({ nummer }) => nummer && !nummern.has(nummer) && nummern.add(nummer)),
  };
}

export function leseVcard(text: string): Adresskarte[] {
  const karten: Adresskarte[] = [];
  // let: die Karte, in der die Schleife steht; außerhalb von BEGIN und END keine
  let offen: { karte: Adresskarte; anzeige: string; alsFirma: boolean } | null = null;
  for (const roh of zeilen(text)) {
    const zeile = lies(roh);
    if (!zeile) continue;
    if (zeile.feld === "BEGIN") offen = { karte: leer(), anzeige: "", alsFirma: false };
    else if (!offen) continue;
    else if (zeile.feld === "END") {
      const karte = fertig(offen.karte, offen.anzeige, offen.alsFirma);
      if (karte) karten.push(karte);
      offen = null;
    } else if (zeile.feld === "FN") offen.anzeige = ohneMaske(zeile.wert);
    else if (zeile.feld === "X-ABSHOWAS") offen.alsFirma = zeile.wert.trim().toUpperCase() === "COMPANY";
    else FELDER[zeile.feld]?.(offen.karte, zeile);
  }
  return karten;
}

/** Ältere Programme schreiben die Datei in Windows-1252; UTF-8 fällt an ungültigen Bytes auf */
export function dekodiere(bytes: Uint8Array): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

/** Antwort der Kontaktauswahl des Browsers (Contact Picker API, bisher Chrome auf Android) */
export interface GewaehlterKontakt {
  name?: string[];
  email?: string[];
  tel?: string[];
  address?: { addressLine?: string[]; city?: string; postalCode?: string; country?: string; organization?: string }[];
}

export function ausAuswahl(gewaehlt: readonly GewaehlterKontakt[]): Adresskarte[] {
  return gewaehlt.flatMap(({ name = [], email = [], tel = [], address = [] }) => {
    const [anschrift] = address;
    const karte: Adresskarte = {
      ...leer(),
      firma: anschrift?.organization?.trim() ?? "",
      emails: email,
      telefone: tel.map((nummer) => ({ nummer: nummer.trim(), zweck: "mobil" })),
      strasse: anschrift?.addressLine?.[0] ?? "",
      adresszusatz: anschrift?.addressLine?.slice(1).join(", ") ?? "",
      plz: anschrift?.postalCode ?? "",
      ort: anschrift?.city ?? "",
      land: landCode(anschrift?.country ?? ""),
    };
    return fertig({ ...karte, ...teileNamen(name[0] ?? "") }, name[0] ?? "", false) ?? [];
  });
}
