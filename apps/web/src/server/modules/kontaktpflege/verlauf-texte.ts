import { DUNNING_LEVELS, type DunningLevel, formatCurrency, istRueckgabe, WRITE_OFF_KINDS, type WriteOffKind } from "@haben/core";
import { formatDate, formatSize } from "../../../lib/format.ts";
import { BELEG_ARTEN, type BelegArt, belegPfad } from "../../../openbuch/verlauf/arten.ts";
import { standText } from "../../../openbuch/zahlungen/art.ts";
import type { angebotsStaende, listInvoicesByIds } from "../rechnungen/index.ts";
import type { UeberweisungPosten } from "../zahlungen/index.ts";
import { type BezugAngaben, belegTitel } from "./bezug.ts";

/** Was je Art in der Zeitleiste steht: Titel, eine Zeile darunter, Betrag und wohin die Zeile führt. Ohne Datenbank */

export type EintragArt =
  | BelegArt
  | "mahnung"
  | "archiv"
  | "zahlung"
  | "ueberweisung"
  | "ausbuchung"
  | "mail"
  | "portal"
  | "notiz"
  | "unterlage"
  | "aufgabe"
  | "kommentar";

/** Spalte `daten` der Quellen (verlauf-quellen.ts) */
export type Daten = Record<string, unknown>;

type RechnungsStand = Pick<
  Awaited<ReturnType<typeof listInvoicesByIds>>[number],
  "listStatus" | "dueDate" | "gross" | "paid" | "open" | "settledOn" | "cancelledBy" | "correctsNumber" | "raten"
>;
type AngebotsStand = Awaited<ReturnType<typeof angebotsStaende>> extends Map<string, infer Stand> ? Stand : never;
type Ton = "neutral" | "ok" | "info" | "warn" | "danger";

/** Rechnung und Angebot zeigen denselben Status wie in ihrer Liste, alles andere ein Wort */
export type VerlaufStatus =
  | { art: "rechnung"; rechnung: RechnungsStand }
  | { art: "angebot"; angebot: AngebotsStand }
  | { art: "wort"; wort: string; ton: Ton; entwurf?: true };

export interface Beschreibung {
  titel: string;
  /** Leise Zeile unter dem Titel */
  detail: string;
  /** Text einer Notiz, eines Kommentars, einer Aufgabe */
  text: string;
  /** Wer es geschrieben, abgelegt oder erledigt hat */
  person: string | null;
  betrag: string | null;
  status: VerlaufStatus | null;
  /** Seite dahinter; bei einer Unterlage die Datei */
  pfad: string | null;
  /** Was mit einer E-Mail hinausging; ohne Pfad, wenn die Kopie nicht zu sehen ist */
  dateien: { name: string; pfad: string | null }[];
  /** Autor eines Kommentars, damit nur er ihn ändert */
  von: string | null;
  geaendert: boolean;
}

const wort = (text: string, ton: Ton = "neutral"): VerlaufStatus => ({ art: "wort", wort: text, ton });
const entwurf = (text: string): VerlaufStatus => ({ art: "wort", wort: text, ton: "neutral", entwurf: true });

const s = (daten: Daten, name: string): string | null => {
  const wert = daten[name];
  return typeof wert === "string" && wert !== "" ? wert : null;
};
const geld = (daten: Daten, vorzeichen = 1): string | null =>
  daten.betrag == null ? null : formatCurrency(Number(daten.betrag) * vorzeichen, s(daten, "waehrung") ?? "EUR");
const ja = (daten: Daten, name: string) => daten[name] === true;

/** Seite des Belegs, den eine Zahlung, eine Mail oder ein Besuch im Portal betrifft */
function zielPfad(daten: Daten): string | null {
  const art = BELEG_ARTEN.find((a) => s(daten, a) !== null);
  return art ? belegPfad({ art, id: s(daten, art)! }) : null;
}

const ARCHIV: Record<string, string> = {
  invoice: "Rechnung",
  creditnote: "Gutschrift",
  downpaymentinvoice: "Abschlagsrechnung",
  salesinvoice: "Einnahmebeleg",
  salescreditnote: "Einnahme-Gutschrift",
  purchaseinvoice: "Ausgabebeleg",
  purchasecreditnote: "Ausgabe-Gutschrift",
};

const WEG: Record<string, string> = { bank: "", kasse: "bar", privat: "privat bezahlt" };

const MAIL: Record<string, string> = {
  rechnung: "Rechnung per E-Mail",
  mahnung: "Mahnung per E-Mail",
  angebot: "Angebot per E-Mail",
  nachfassen: "Nachfrage zum Angebot",
  uebersicht: "Offene Rechnungen per E-Mail",
  ratenzahlung: "Ratenzahlung per E-Mail",
  kundenportal: "E-Mail des Kundenportals",
  belegkorrektur: "Bitte um Korrektur",
  postfach: "Rückmeldung zu einer Datei",
  ruecknahme: "Rücknahme der Mahnung per E-Mail",
  auftragsbestaetigung: "Auftragsbestätigung per E-Mail",
  // E-Mails von vor #4386
  bestaetigung: "Auftragsbestätigung per E-Mail",
  lieferschein: "Lieferschein per E-Mail",
  entwurf: "Entwurf per E-Mail",
};

/** Gespeicherte Anhänge einer E-Mail. Die Kopie öffnet /api/gesendet nur zum Verkauf, eine Unterlage nur mit dem Recht an Kontakten */
function mailDateien(id: string, daten: Daten, unterlagen: boolean): Beschreibung["dateien"] {
  const dateien = (daten.dateien ?? []) as { position: number; name: string; herkunft: string }[];
  return dateien.map(({ position, name, herkunft }) => {
    if (herkunft === "unterlage" && !unterlagen) return { name: "Unterlage am Kontakt", pfad: null };
    return { name, pfad: s(daten, "kind") === "belegkorrektur" ? null : `/api/gesendet/${id}/${position}` };
  });
}

const ANBIETER: Record<string, string> = { stripe: "Stripe", mollie: "Mollie", paypal: "PayPal" };
const LINK: Record<string, string> = {
  angebot: "Angebot",
  auftragsbestaetigung: "Auftragsbestätigung",
  lieferschein: "Lieferschein",
  rechnung: "Rechnung",
  mahnung: "Mahnung zur Rechnung",
};

function portal(daten: Daten): Partial<Beschreibung> {
  const nummer = s(daten, "nummer") ?? "";
  const beleg = `${LINK[s(daten, "linkart") ?? "angebot"]} ${nummer}`;
  const name = s(daten, "name");
  switch (s(daten, "was")) {
    case "geoeffnet":
      return { titel: `${beleg} angesehen`, detail: "Kunde im Kundenportal" };
    case "heruntergeladen":
      return { titel: `${beleg} heruntergeladen`, detail: "Kunde im Kundenportal" };
    case "gesperrt":
      return { titel: `Kundenlink zu ${beleg} gesperrt`, detail: "Zu viele falsche Eingaben", status: wort("Gesperrt", "warn") };
    case "angenommen":
      return {
        titel: `Angebot ${nummer} angenommen`,
        detail: [name && `von ${name}`, ja(daten, "vor_ort") && "vor Ort unterschrieben"].filter(Boolean).join(", "),
        betrag: geld(daten),
        status: wort("Angenommen", "ok"),
      };
    case "abgelehnt":
      return { titel: `Angebot ${nummer} abgelehnt`, detail: name ? `von ${name}` : "", text: s(daten, "grund") ?? "", status: wort("Abgelehnt", "danger") };
    case "widerruf":
      return { titel: `Annahme von Angebot ${nummer} widerrufen`, detail: name ? `von ${name}` : "", status: wort("Widerruf", "warn") };
    default: {
      const zurueck = Number(daten.zurueck ?? 0);
      return {
        titel: `Rechnung ${nummer} online bezahlt`,
        detail: `über ${ANBIETER[s(daten, "anbieter") ?? ""] ?? "den Zahlungsanbieter"}`,
        betrag: geld(daten),
        // Der Anbieter sagt nur, wie viel zurückging, nicht, ob erstattet oder zurückgebucht
        status: zurueck > 0 ? wort(zurueck >= Number(daten.betrag) ? "Zurückgegangen" : "Teilweise zurückgegangen", "warn") : null,
      };
    }
  }
}

/** Zahlungsstreit und Käuferbeschwerde heißen nur beim Dienstleister so (packages/import) */
const STREITFALL = /zahlungsstreit|k(ä|ae)uferbeschwerde|\bdispute\b/i;

/**
 * Warum Geld gegen die übliche Richtung floss: Bei einer Rechnung kommt es herein, bei einem Beleg geht es hinaus. Holt die Bank
 * oder der Zahlungsdienstleister eine Zahlung zurück, ist das keine Erstattung; der Beleg ist wieder offen.
 */
function gegenrichtung(daten: Daten, hin: boolean): string {
  const angaben = { type: s(daten, "typ"), purpose: s(daten, "zweck") ?? "", bankReference: s(daten, "referenz") ?? "", anbieter: s(daten, "anbieter") };
  const zurueck = ja(daten, "lastschrift") || istRueckgabe(angaben) || (angaben.anbieter !== null && STREITFALL.test(`${angaben.type} ${angaben.purpose}`));
  if (!zurueck) return hin ? "Erstattung an den Kunden" : "Erstattung erhalten";
  if (angaben.anbieter !== null) return "Zahlung zurückgebucht";
  return hin ? "Lastschrift zurückgegeben" : "Zahlung zurückgekommen";
}

function zahlung(daten: Daten): Partial<Beschreibung> {
  const betrag = Number(daten.betrag);
  const hin = s(daten, "rechnung") !== null;
  const ueblich = hin ? betrag >= 0 : betrag <= 0;
  const titel = ueblich ? (hin ? "Zahlung erhalten" : "Zahlung gesendet") : gegenrichtung(daten, hin);
  const weg = [s(daten, "konto"), WEG[s(daten, "weg") ?? ""]].filter(Boolean).join(", ");
  return {
    titel,
    detail: [`${hin ? "Rechnung" : "Beleg"} ${s(daten, "nummer") ?? ""}`.trim(), weg].filter(Boolean).join(" · "),
    betrag: geld(daten, Math.sign(betrag) || 1),
  };
}

function ueberweisung(daten: Daten, posten: UeberweisungPosten | null): Partial<Beschreibung> {
  const [referenz, termin, nummer] = [s(daten, "referenz"), s(daten, "termin"), s(daten, "nummer")];
  const stand = posten && standText(posten);
  return {
    titel: referenz ? "Überweisung" : "Überweisung vorbereitet",
    detail: [nummer ? `Beleg ${nummer}` : s(daten, "zweck"), termin && `zum ${formatDate(termin)}`, s(daten, "konto")].filter(Boolean).join(" · "),
    betrag: geld(daten),
    status: stand && wort(stand.text, stand.tone),
    pfad: referenz ? `/ueberweisungen/erzeugt?suche=${encodeURIComponent(referenz)}` : "/ueberweisungen",
  };
}

/** Was ein Eintrag über seine Zeile hinaus braucht: worum es in einem Kommentar geht, wie weit eine Überweisung ist */
interface Dazu {
  bezug?: BezugAngaben | null;
  posten?: UeberweisungPosten | null;
  /** Ob die Person Unterlagen am Kontakt sieht */
  unterlagen?: boolean;
}

function kern(art: EintragArt, id: string, daten: Daten, { bezug = null, posten = null, unterlagen = false }: Dazu): Partial<Beschreibung> {
  switch (art) {
    case "angebot":
    case "auftragsbestaetigung":
    case "rechnung":
      return {
        titel: belegTitel(art, { nummer: s(daten, "nummer"), zusatz: null, kind: s(daten, "kind"), variant: s(daten, "variant"), typ: s(daten, "typ") }),
        betrag: geld(daten),
        status: s(daten, "nummer") ? null : entwurf("Entwurf"),
        pfad: belegPfad({ art, id }),
      };
    case "lieferschein":
      return {
        titel: `Lieferschein ${s(daten, "nummer") ?? ""}`.trim(),
        status: ja(daten, "storniert") ? wort("Storniert", "danger") : null,
        pfad: belegPfad({ art, id }),
      };
    case "beleg":
      return {
        titel: `Beleg ${s(daten, "nummer") ?? s(daten, "datei") ?? ""}`.trim(),
        betrag: geld(daten),
        status: ja(daten, "storniert") ? wort("Storniert", "danger") : ja(daten, "gebucht") ? wort("Gebucht") : entwurf("Zu prüfen"),
        pfad: belegPfad({ art, id }),
      };
    case "mahnung":
      return {
        titel: `${DUNNING_LEVELS[Number(daten.stufe) as DunningLevel].label} zur Rechnung ${s(daten, "nummer") ?? ""}`.trim(),
        betrag: geld(daten),
        pfad: zielPfad(daten),
      };
    case "archiv":
      return {
        titel: [ARCHIV[s(daten, "typ") ?? ""] ?? "Beleg", s(daten, "nummer")].filter(Boolean).join(" "),
        detail: "Aus dem Archiv des Umzugs",
        betrag: geld(daten),
        pfad: `/archiv/beleg/${id}`,
      };
    case "zahlung":
      return { ...zahlung(daten), pfad: zielPfad(daten) };
    case "ueberweisung":
      return ueberweisung(daten, posten);
    case "ausbuchung":
      return {
        titel: WRITE_OFF_KINDS[s(daten, "grund") as WriteOffKind] ?? "Ausbuchung",
        detail: s(daten, "nummer") ?? "",
        betrag: geld(daten, Math.sign(Number(daten.betrag)) || 1),
        pfad: zielPfad(daten),
      };
    case "mail": {
      const dateien = mailDateien(id, daten, unterlagen);
      const anhaenge = Array.isArray(daten.anhaenge) && dateien.length === 0 ? daten.anhaenge.length : 0;
      const zusammen = Number(daten.zusammen ?? 1);
      return {
        titel: zusammen > 1 ? `${zusammen} Mahnungen in einer E-Mail` : (MAIL[s(daten, "kind") ?? ""] ?? "E-Mail"),
        detail: [`an ${s(daten, "an") ?? ""}`, s(daten, "betreff"), anhaenge > 0 && (anhaenge === 1 ? "1 Anhang" : `${anhaenge} Anhänge`)]
          .filter(Boolean)
          .join(" · "),
        text: ja(daten, "ok") ? "" : (s(daten, "fehler") ?? ""),
        status: ja(daten, "ok") ? null : wort("Nicht gesendet", "danger"),
        pfad: zielPfad(daten),
        dateien,
      };
    }
    case "portal":
      return { ...portal(daten), pfad: zielPfad(daten) };
    case "notiz":
      return {
        titel: "Notiz",
        detail: s(daten, "quelle") ? `aus ${s(daten, "quelle") === "sevdesk" ? "sevDesk" : "einem Umzug"}` : "",
        text: s(daten, "text") ?? "",
        geaendert: s(daten, "geaendert") !== null,
      };
    case "unterlage":
      return { titel: s(daten, "label") ?? "", detail: `${s(daten, "datei") ?? ""} (${formatSize(Number(daten.groesse))})`, pfad: `/api/unterlage/${id}` };
    case "aufgabe":
      return { titel: `Aufgabe erledigt: ${s(daten, "titel") ?? ""}`, text: s(daten, "text") ?? "", pfad: `/aufgaben?aufgabe=${id}` };
    case "kommentar":
      return {
        titel: `Kommentar zu ${bezug?.titel ?? "einem Beleg"}`,
        text: s(daten, "text") ?? "",
        von: s(daten, "von"),
        geaendert: s(daten, "geaendert") !== null,
        pfad: bezug && s(daten, "unterlage") === null ? bezug.pfad : null,
      };
  }
}

export function beschreibe(art: EintragArt, id: string, daten: Daten, dazu: Dazu = {}): Beschreibung {
  const person = s(daten, "person");
  const leer = { titel: "", detail: "", text: "", betrag: null, status: null, pfad: null, dateien: [], von: null, geaendert: false };
  return { ...leer, person, ...kern(art, id, daten, dazu) };
}
