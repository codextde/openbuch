import {
  bilanziert,
  type Bundesland,
  ERINNERUNG_TAGE_VORGABE,
  isGmbhOderUg,
  isKapitalgesellschaft,
  parseBaseRate,
  parseEuro,
  PFLICHTANGABEN,
  type Rechtsform,
} from "@haben/core";
import { land } from "../../lib/land.ts";
import type { saveCompany } from "../../server/functions/company.ts";
import type { loadCompany } from "../../server/modules/stammdaten/index.ts";
import { type PrivatanteilTexte, privatanteilWerte } from "../PrivatanteilVorgaben.tsx";
import type { Mahngebuehren } from "./kurzwerte.ts";

type Firma = Awaited<ReturnType<typeof loadCompany>>;
export type FirmaDaten = Parameters<typeof saveCompany>[0]["data"];

/**
 * Die Angaben, die „Speichern“ in den Firmendaten an den Server schickt, aus dem Formular und dem Zustand der Abschnitte.
 * Die Felder zugeklappter Abschnitte stehen im Formular und gehen mit.
 */
export function firmaDaten({
  form,
  company,
  rechtsform,
  skonto,
  fees,
  privatanteile,
}: {
  form: FormData;
  company: Firma;
  rechtsform: Rechtsform;
  skonto: FirmaDaten["skonto"];
  fees: Mahngebuehren;
  privatanteile: PrivatanteilTexte;
}): FirmaDaten {
  const text = (name: string) => String(form.get(name) ?? "");
  const gesellschaft = isKapitalgesellschaft(rechtsform);
  const register = PFLICHTANGABEN[rechtsform];
  const komplementaerin = register?.komplementaerin;
  const zweig = register?.zweigniederlassung;
  return {
    name: text("name"),
    namenszusatz: text("namenszusatz"),
    rechtsform,
    // Ohne Register stehen die Felder nicht im Formular; gespeicherte Angaben bleiben
    sitz: register ? text("sitz") : company.sitz,
    registergericht: register ? text("registergericht") : company.registergericht,
    registernummer: register ? text("registernummer") : company.registernummer,
    geschaeftsfuehrer: register?.leitung ? text("geschaeftsfuehrer") : company.geschaeftsfuehrer,
    aufsichtsratVorsitz: register?.leitung ? text("aufsichtsratVorsitz") : company.aufsichtsratVorsitz,
    inGruendung: isGmbhOderUg(rechtsform) && form.get("inGruendung") === "on",
    eingetragenAm: register ? text("eingetragenAm") || null : company.eingetragenAm,
    komplementaerin: komplementaerin ? text("komplementaerin") : company.komplementaerin,
    komplementaerinSitz: komplementaerin ? text("komplementaerinSitz") : company.komplementaerinSitz,
    komplementaerinRegistergericht: komplementaerin ? text("komplementaerinRegistergericht") : company.komplementaerinRegistergericht,
    komplementaerinRegisternummer: komplementaerin ? text("komplementaerinRegisternummer") : company.komplementaerinRegisternummer,
    zweigniederlassung: zweig ? text("zweigniederlassung") : company.zweigniederlassung,
    zweigniederlassungRegistergericht: zweig ? text("zweigniederlassungRegistergericht") : company.zweigniederlassungRegistergericht,
    zweigniederlassungRegisternummer: zweig ? text("zweigniederlassungRegisternummer") : company.zweigniederlassungRegisternummer,
    strasse: text("strasse"),
    plz: text("plz"),
    ort: text("ort"),
    postanschriftAdresszusatz: text("postanschriftAdresszusatz"),
    postanschriftStrasse: text("postanschriftStrasse"),
    postanschriftPlz: text("postanschriftPlz"),
    postanschriftOrt: text("postanschriftOrt"),
    email: text("email"),
    steuernummer: text("steuernummer"),
    // Auch beim Abschicken mit Enter formatieren, bevor das Feld verlassen wurde.
    ustId: land.eigeneUstId.formatieren(text("ustId")),
    weeeNummer: text("weeeNummer"),
    gln: text("gln"),
    finanzamt: text("finanzamt"),
    bundesland: (text("bundesland") || null) as Bundesland | null,
    versteuerung: text("versteuerung") === "soll" ? "soll" : "ist",
    telefon: text("telefon"),
    bank: text("bank"),
    iban: text("iban").toUpperCase().replace(/\s/g, ""),
    bic: text("bic").toUpperCase().replace(/\s/g, ""),
    kontoinhaber: text("kontoinhaber"),
    glaeubigerId: text("glaeubigerId"),
    kontenrahmen: text("kontenrahmen") === "SKR04" ? "SKR04" : "SKR03",
    paymentTermDays: Number(text("paymentTermDays") || 14),
    skonto,
    // Vorgabe und leeres Feld speichert companySchema als leer (#1211)
    zahlungssatz: text("zahlungssatz"),
    schlusssatzAngebot: text("schlusssatzAngebot"),
    zahlungslink: text("zahlungslink"),
    zahlungslinkText: text("zahlungslinkText"),
    defaultFormat: (text("defaultFormat") || "zugferd") as "zugferd" | "xrechnung-cii" | "xrechnung-ubl",
    kleinunternehmer: form.get("kleinunternehmer") === "on",
    // Nur, wo das Feld steht (useRegelbesteuerung); fehlt es, bleibt der gespeicherte Tag
    regelbesteuerungAb: form.has("regelbesteuerungAb") ? text("regelbesteuerungAb") || null : undefined,
    foundedOn: text("foundedOn") || null,
    // Nur Gesellschaften mit Registereintrag und Bilanz wählen ihn; jede andere Rechtsform rechnet im Kalenderjahr
    wirtschaftsjahrBeginn: bilanziert(rechtsform) ? Number(text("wirtschaftsjahrBeginn") || company.wirtschaftsjahrBeginn) : 1,
    ersteVoranmeldung: text("ersteVoranmeldung") || null,
    ersteJahreserklaerung: Number(text("ersteJahreserklaerung")) || null,
    ohneVorsteuerabzug: form.get("ohneVorsteuerabzug") === "on",
    einkunftsart: text("einkunftsart") === "gewerbe" ? "gewerbe" : text("einkunftsart") === "selbstaendig" ? "selbstaendig" : null,
    taetigkeit: text("taetigkeit"),
    dunning: {
      // Geprüft mit baseRateError; leer heißt keine Verzugszinsen
      baseRate: text("dunning-baseRate").trim() ? parseBaseRate(text("dunning-baseRate")) : null,
      fees: {
        "1": parseEuro(fees["1"] || "0") ?? 0,
        "2": parseEuro(fees["2"] || "0") ?? 0,
        "3": parseEuro(fees["3"] || "0") ?? 0,
      },
      deadlineDays: Number(text("dunning-deadlineDays").trim() || 10),
      autoBaseRate: form.get("dunning-autoBaseRate") === "on",
      reminderAfterDays: Number(text("dunning-reminderAfterDays").trim() || ERINNERUNG_TAGE_VORGABE),
    },
    privateShares: privatanteilWerte(privatanteile, gesellschaft),
  };
}
