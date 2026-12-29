import {
  type KommunikationEintrag,
  istPersonenname,
  type KontaktBankverbindung,
  normalizeGln,
  glnProblem,
  type Personenname,
  plzProblem,
  splitEmails,
} from "@haben/core";
import type { KONTAKT_ZUSATZFELDER } from "./kontakt-felder.ts";
import type { rowReader } from "./mapping.ts";
import { parseImportCountry, parseImportTelefon } from "./values.ts";

/*
 * Was der Kontaktimport über die Grundfelder hinaus aus einer Zeile liest (kontakt-felder.ts): Kontaktwege je Zweck, Bankangaben,
 * Lieferanschrift, Notiz und einen Ansprechpartner. Eine Angabe, die ohne eine andere nichts nützt (BIC ohne IBAN), entfällt
 * mit einem Hinweis; eine, die sich nicht lesen lässt, macht die Zeile fehlerhaft.
 */

export interface ImportPerson {
  person: Personenname;
  funktion: string;
  telefon: string;
  email: string;
}

export interface ImportAnschrift {
  name: string;
  adresszusatz: string;
  strasse: string;
  plz: string;
  ort: string;
  land: string;
}

export interface KontaktZusatz {
  /** Name in Teilen, wenn die Zeile eine Privatperson ist */
  person: Personenname | null;
  steuernummer: string;
  gln: string;
  /** Alle E-Mails, Nummern und Webseiten der Zeile, je mit ihrem Zweck */
  kommunikation: KommunikationEintrag[];
  bankverbindung: KontaktBankverbindung | null;
  lieferanschrift: ImportAnschrift | null;
  zahlungsziel: number | null;
  notiz: string;
}

type Reader = ReturnType<typeof rowReader>;
type Feld = (typeof KONTAKT_ZUSATZFELDER)[number]["key"] | "email" | "telefon";

const TELEFONE = [
  ["telefon", "arbeit"],
  ["telefonBuero", "arbeit"],
  ["mobil", "mobil"],
  ["telefonPrivat", "privat"],
  ["telefonWeitere", "arbeit"],
  ["fax", "fax"],
] as const satisfies readonly (readonly [Feld, string])[];
const EMAILS = ["email", "emailBuero", "emailPrivat", "emailWeitere"] as const satisfies readonly Feld[];

/** telefonProblem nennt „Telefon“ schon selbst */
const ohneFeldname = (meldung: string) => meldung.replace(/^Telefon: /, "");

/** Mehrere Nummern einer Zelle trennt ein Komma oder Semikolon; doppelte Einträge der Zeile fallen zusammen */
function kontaktwege(read: Reader): KommunikationEintrag[] {
  const telefone = TELEFONE.flatMap(([key, zweck]) =>
    read
      .raw(key)
      .split(/[,;]/)
      .filter((teil) => teil.trim())
      .flatMap((teil): KommunikationEintrag[] => {
        const nummer = parseImportTelefon(teil.trim());
        if (nummer.ok) return [{ art: "telefon", zweck, wert: nummer.value }];
        read.errors.push(`${read.label(key)}: ${ohneFeldname(nummer.error)}`);
        return [];
      }),
  );
  const emails = EMAILS.flatMap((key) => splitEmails(read.text(key)).map((wert): KommunikationEintrag => ({ art: "email", zweck: "allgemein", wert })));
  const webseite = read.text("webseite");
  if (/\s/.test(webseite)) read.errors.push(`Webseite: „${webseite}“ enthält Leerzeichen`);
  const alle = [...emails, ...telefone, ...(webseite ? [{ art: "webseite" as const, zweck: "allgemein", wert: webseite }] : [])];
  return [...new Map(alle.map((e) => [`${e.art} ${e.wert.toLowerCase()}`, e] as const).reverse()).values()].reverse();
}

function bankverbindung(read: Reader, iban: string, hinweise: string[]): KontaktBankverbindung | null {
  const [kontoinhaber, bezeichnung] = [read.text("kontoinhaber"), read.text("bankname")];
  const bic = read.text("bic").replace(/\s+/g, "").toUpperCase();
  if (iban) return { iban, bic, kontoinhaber, bezeichnung, bevorzugt: true, aktiv: true };
  if (bic || kontoinhaber || bezeichnung) hinweise.push("Bankangaben ohne IBAN ausgelassen");
  return null;
}

/** Ohne Straße, PLZ und Ort lässt sich nichts liefern; eine Lieferanschrift wie die Anschrift selbst braucht niemand */
function lieferanschrift(read: Reader, name: string, eigene: Omit<ImportAnschrift, "name">, hinweise: string[]): ImportAnschrift | null {
  const land = parseImportCountry(read.raw("lieferLand"));
  const anschrift = {
    name: read.text("lieferName") || name,
    adresszusatz: read.text("lieferZusatz"),
    strasse: read.text("lieferStrasse"),
    plz: read.text("lieferPlz"),
    ort: read.text("lieferOrt"),
    land: land.ok ? land.value : "DE",
  };
  const { strasse, plz, ort } = anschrift;
  if (!strasse && !plz && !ort) return null;
  if (!land.ok) read.errors.push(`Lieferanschrift: ${land.error}`);
  if (!strasse || !plz || !ort) {
    hinweise.push("Unvollständige Lieferanschrift ausgelassen");
    return null;
  }
  const problem = plzProblem(anschrift.land, plz);
  if (problem) read.errors.push(`Lieferanschrift: ${problem}`);
  const gleich = anschrift.name === name && (["strasse", "plz", "ort", "land"] as const).every((teil) => anschrift[teil] === eigene[teil]);
  return gleich ? null : anschrift;
}

function zahlungsziel(read: Reader): number | null {
  const raw = read.raw("zahlungsziel");
  if (!raw) return null;
  const tage = /^(\d{1,3})(?:\s*Tage?)?$/i.exec(raw)?.[1];
  if (tage === undefined || Number(tage) > 120) read.errors.push(`Zahlungsziel: „${raw}“; möglich sind 0 bis 120 Tage`);
  return Number(tage ?? 0);
}

/**
 * Die Person der Zeile: aus den Spalten „Ansprechpartner“, sonst aus Vor- und Nachname, wenn daneben eine Firma steht. Eine
 * Anrede allein („Firma“) ist keine Person.
 */
export function ansprechpartner(read: Reader, firma: string, name: Personenname): ImportPerson | null {
  const angaben = { funktion: read.text("apFunktion"), email: read.text("apEmail") };
  const telefon = parseImportTelefon(read.raw("apTelefon"));
  if (!telefon.ok) read.errors.push(`Ansprechpartner: Telefon: ${ohneFeldname(telefon.error)}`);
  const eigene = { anrede: read.text("apAnrede"), titel: read.text("apTitel"), vorname: read.text("apVorname"), nachname: read.text("apNachname") };
  const person = istPersonenname(eigene) || !firma ? eigene : name;
  const weitere = angaben.email || read.raw("apTelefon");
  if (!person.vorname && !person.nachname && !weitere) return null;
  if (!person.nachname) {
    read.errors.push(`Ansprechpartner: Der Nachname fehlt${person.vorname ? ` zu „${person.vorname}“` : ""}`);
    return null;
  }
  return { person, ...angaben, telefon: telefon.ok ? telefon.value : "" };
}

/** Liest die Zusatzfelder außer dem Ansprechpartner; Fehler gehen an `read.errors`, Hinweise an `hinweise` */
export function kontaktZusatz(
  read: Reader,
  { name, person, iban, anschrift }: { name: string; person: Personenname | null; iban: string; anschrift: Omit<ImportAnschrift, "name"> },
  hinweise: string[],
): KontaktZusatz {
  const gln = normalizeGln(read.text("gln"));
  const glnFehler = glnProblem(gln);
  if (glnFehler) read.errors.push(`GLN: ${glnFehler}`);
  if (EMAILS.filter((key) => read.raw(key) !== "").length > 1)
    hinweise.push("Mehrere E-Mail-Adressen: Belege gehen an alle, bis du am Kontakt einen Zweck wählst");
  return {
    person,
    steuernummer: read.text("steuernummer"),
    gln,
    kommunikation: kontaktwege(read),
    bankverbindung: bankverbindung(read, iban, hinweise),
    lieferanschrift: lieferanschrift(read, name, anschrift, hinweise),
    zahlungsziel: zahlungsziel(read),
    notiz: read.text("notiz"),
  };
}
