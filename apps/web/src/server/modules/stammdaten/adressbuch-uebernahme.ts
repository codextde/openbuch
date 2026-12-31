import { anzeigename, MAX_KOMMUNIKATION_JE_ART, type KommunikationEintrag, splitEmails, telefonProblem } from "@haben/core";
import { isNull } from "drizzle-orm";
import { z } from "zod";
import { type Adresskarte, KARTEN_MAX, kartenName } from "../../../openbuch/kontakte/adresskarte.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { meldenAlle } from "../webhooks/index.ts";
import { type ContactInput, contactSchema } from "./contact-input.ts";
import { ContactError } from "./contact-feldpruefung.ts";
import { insertContactPerson } from "./contact-persons.ts";
import { insertContact } from "./contacts.ts";

/*
 * Kontakte aus dem Telefonbuch (openbuch/kontakte/adresskarte.ts): Eine Person in einer Firma wird Ansprechpartner der Firma,
 * mehrere Personen derselben Firma stehen an einem Kontakt. Unlesbare Nummern und Adressen fallen weg, statt alles aufzuhalten.
 */

const text = (max: number) => z.string().trim().max(max);

export const adresskarteSchema = z.object({
  firma: text(200),
  titel: text(50),
  vorname: text(100),
  nachname: text(100),
  funktion: text(100),
  emails: z.array(text(200)).max(20),
  telefone: z.array(z.object({ nummer: text(60), zweck: z.enum(["arbeit", "mobil", "privat", "fax"]) })).max(20),
  webseiten: z.array(text(500)).max(20),
  adresszusatz: text(100),
  strasse: text(200),
  plz: text(10),
  ort: text(100),
  land: z.string().regex(/^(?:[A-Z]{2})?$/),
}) satisfies z.ZodType<Adresskarte>;

export const uebernahmeSchema = z.object({ karten: z.array(adresskarteSchema).min(1).max(KARTEN_MAX), rolle: z.enum(["kunde", "lieferant"]) });

const vergleichbar = (wert: string) => wert.normalize("NFKC").toLocaleLowerCase("de").replace(/\s+/g, " ").trim();

/** Welche der Karten es schon gibt: gleicher Name oder eine gemeinsame E-Mail-Adresse; je Karte der Kontakt oder null */
export async function vorhandeneKontakte(karten: readonly { name: string; emails: readonly string[] }[]): Promise<({ id: string; name: string } | null)[]> {
  const kontakte = await db
    .select({ id: schema.contacts.id, name: schema.contacts.name, email: schema.contacts.email })
    .from(schema.contacts)
    .where(isNull(schema.contacts.archivedAt));
  const bekannt = new Map<string, { id: string; name: string }>();
  for (const { id, name, email } of kontakte)
    for (const merkmal of [`n:${vergleichbar(name)}`, ...splitEmails(email ?? "").map((adresse) => `e:${vergleichbar(adresse)}`)])
      if (!bekannt.has(merkmal)) bekannt.set(merkmal, { id, name });
  return karten.map(({ name, emails }) => {
    const treffer = [`n:${vergleichbar(name)}`, ...emails.map((adresse) => `e:${vergleichbar(adresse)}`)].find((merkmal) => bekannt.has(merkmal));
    return treffer ? bekannt.get(treffer)! : null;
  });
}

const istEmail = (wert: string) => z.email().safeParse(wert).success;
const istWebseite = (wert: string) => wert.length <= 200 && /^(?:https?:\/\/)?[^\s/]+\.[^\s]+$/.test(wert);

function kontaktwege({ emails, telefone, webseiten }: Adresskarte): KommunikationEintrag[] {
  return [
    ...emails
      .filter(istEmail)
      .slice(0, MAX_KOMMUNIKATION_JE_ART)
      .map((wert) => ({ art: "email" as const, zweck: "allgemein", wert })),
    ...telefone
      .filter(({ nummer }) => !telefonProblem(nummer))
      .slice(0, MAX_KOMMUNIKATION_JE_ART)
      .map(({ nummer, zweck }) => ({ art: "telefon" as const, zweck, wert: nummer })),
    ...webseiten
      .filter(istWebseite)
      .slice(0, MAX_KOMMUNIKATION_JE_ART)
      .map((wert) => ({ art: "webseite" as const, zweck: "allgemein", wert })),
  ];
}

const personVon = ({ titel, vorname, nachname }: Adresskarte) => (vorname || nachname ? { anrede: "", titel, vorname, nachname } : null);

function eingabeAus(karte: Adresskarte, rolle: "kunde" | "lieferant"): ContactInput {
  // An der Firma stehen die Wege der Firma; die einer Person darin stehen an der Person
  const eigene = !karte.firma || !personVon(karte);
  return {
    kundennummer: "",
    name: kartenName(karte),
    person: karte.firma ? null : personVon(karte),
    adresszusatz: karte.adresszusatz,
    strasse: karte.strasse,
    plz: karte.plz,
    ort: karte.ort,
    land: karte.land || "DE",
    ustId: "",
    leitwegId: "",
    defaultFormat: null,
    language: "de",
    isCustomer: rolle === "kunde",
    isSupplier: rolle === "lieferant",
    kommunikation: eigene ? kontaktwege(karte) : kontaktwege({ ...karte, emails: [], telefone: [] }),
  };
}

/** Legt die Karten an, alle oder keine. Personen derselben Firma kommen an einen Kontakt */
export async function uebernehmeAdresskarten(
  actor: string,
  { karten, rolle }: z.output<typeof uebernahmeSchema>,
): Promise<{ kontakte: number; personen: number }> {
  const jeKontakt = new Map<string, Adresskarte[]>();
  for (const [index, karte] of karten.entries()) {
    const schluessel = karte.firma ? vergleichbar(karte.firma) : `#${index}`;
    jeKontakt.set(schluessel, [...(jeKontakt.get(schluessel) ?? []), karte]);
  }
  return withActor(actor, async (tx) => {
    const ids: string[] = [];
    // let: gezählt über alle Kontakte
    let personen = 0;
    for (const gruppe of jeKontakt.values()) {
      // Die Anschrift steht oft nur an einer der Karten
      const erste = gruppe.find((karte) => !personVon(karte)) ?? gruppe.find(({ ort, strasse }) => ort || strasse) ?? gruppe[0]!;
      const eingabe = contactSchema.safeParse(eingabeAus(erste, rolle));
      if (!eingabe.success) throw new ContactError(`${kartenName(erste)}: ${eingabe.error.issues[0]?.message ?? "nicht lesbar"}`);
      const { id } = await insertContact(tx, eingabe.data);
      ids.push(id);
      for (const karte of erste.firma ? gruppe : []) {
        const person = personVon(karte);
        if (!person) continue;
        const nummer = karte.telefone.find(({ nummer, zweck }) => zweck !== "fax" && !telefonProblem(nummer))?.nummer ?? "";
        await insertContactPerson(tx, actor, id, {
          name: anzeigename(person),
          person,
          email: karte.emails.find(istEmail) ?? "",
          telefon: nummer.slice(0, 50),
          funktion: karte.funktion,
        });
        personen++;
      }
    }
    await meldenAlle(tx, "kontakt.angelegt", ids);
    return { kontakte: ids.length, personen };
  });
}
