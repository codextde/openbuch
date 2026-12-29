import { jeSchluessel, type KommunikationEintrag, kontaktBankverbindungen, kontaktwege, type Personenname, type TagRef } from "@haben/core";
import { asc } from "drizzle-orm";
import { fuerLieferung } from "../../../lib/empfaenger.ts";
import { db, schema } from "../../db/index.ts";
import { tagsOfContacts } from "../tags/index.ts";
import { type ContactPerson, listAllContactPersons } from "./contact-persons.ts";
import { type Contact, listContacts } from "./contacts.ts";
import { alleKontaktangaben } from "./kontaktangaben.ts";

/*
 * Kontakte zum Mitnehmen: eine Tabelle mit den Spalten, die der CSV-Import wieder liest (@haben/import, KONTAKT_SPALTEN).
 * Jede weitere Person steht in einer eigenen Zeile mit derselben Nummer und demselben Namen, wie der Import sie erwartet.
 */

export interface KontaktFuerExport extends Contact {
  person: Personenname | null;
  steuernummer: string;
  gln: string;
  tags: TagRef[];
  notizen: string[];
  personen: ContactPerson[];
}

/** Ohne `ids` alle Kontakte außer der Laufkundschaft und denen, die in einem anderen aufgegangen sind */
export async function kontakteFuerExport(ids: readonly string[] | null): Promise<KontaktFuerExport[]> {
  const { contactNotes: n } = schema;
  const wanted = ids && new Set(ids);
  const [contacts, angaben, personen, notizen] = await Promise.all([
    listContacts(true),
    alleKontaktangaben(),
    listAllContactPersons(),
    db.select({ contactId: n.contactId, text: n.text }).from(n).orderBy(asc(n.createdAt)),
  ]);
  const gewaehlt = contacts.filter(({ id }) => {
    const { systemkontakt, zusammengefuehrtIn } = angaben.get(id) ?? {};
    return !systemkontakt && (wanted ? wanted.has(id) : !zusammengefuehrtIn);
  });
  const personenJe = jeSchluessel(
    personen.filter((p) => !p.deactivatedAt),
    (p) => p.contactId,
  );
  const notizenJe = jeSchluessel(notizen, (notiz) => notiz.contactId);
  const tags = await tagsOfContacts(gewaehlt.map(({ id }) => id));
  return gewaehlt.map((contact) => {
    const { person = null, steuernummer = "", gln = "" } = angaben.get(contact.id) ?? {};
    return {
      ...contact,
      person,
      steuernummer,
      gln,
      tags: tags.get(contact.id) ?? [],
      notizen: (notizenJe.get(contact.id) ?? []).map((notiz) => notiz.text),
      personen: personenJe.get(contact.id) ?? [],
    };
  });
}

type Zeile = Partial<Record<string, string | number | null>>;

/** Die erste Nummer je Zweck in ihre Spalte, was übrig bleibt, in „Büro“ und „weiteres“; mehrere E-Mails ebenso */
function wegeSpalten(wege: readonly KommunikationEintrag[]): Zeile {
  const telefone = (zweck: string) => wege.filter((w) => w.art === "telefon" && w.zweck === zweck).map((w) => w.wert);
  const [telefon, telefonBuero, ...weitere] = telefone("arbeit");
  const [mobil, ...mobile] = telefone("mobil");
  const [telefonPrivat, ...weiterePrivate] = telefone("privat");
  const [email, emailBuero, emailPrivat, ...emails] = [...new Set(wege.filter((w) => w.art === "email").map((w) => w.wert))];
  return {
    email,
    emailBuero,
    emailPrivat,
    emailWeitere: emails.join(", "),
    telefon,
    telefonBuero,
    telefonPrivat,
    mobil,
    telefonWeitere: [...weitere, ...mobile, ...weiterePrivate].join(", "),
    fax: telefone("fax").join(", "),
    webseite: wege.find((w) => w.art === "webseite")?.wert,
  };
}

function personSpalten(person: ContactPerson | undefined): Zeile {
  if (!person) return {};
  const { anrede = "", titel = "", vorname = "", nachname = person.name } = person.person ?? {};
  return {
    apAnrede: anrede,
    apTitel: titel,
    apVorname: vorname,
    apNachname: nachname,
    apFunktion: person.funktion,
    apTelefon: person.telefon,
    apEmail: person.email,
  };
}

/** Zeilen eines Kontakts, je Spalte ein Wert; was fehlt, bleibt leer */
export function exportZeilen(k: KontaktFuerExport): Zeile[] {
  const erkennung = { kundennummer: k.kundennummer, lieferantennummer: k.lieferantennummer, rolle: rolle(k), firma: k.person ? "" : k.name, ...k.person };
  const bank = kontaktBankverbindungen(k);
  const konto = bank.find((b) => b.bevorzugt) ?? bank[0];
  const lieferung = k.lieferanschriften.filter(fuerLieferung);
  const ort = lieferung.find((a) => a.vorgabe) ?? lieferung[0];
  const [erste, ...weitere] = k.personen;
  return [
    {
      ...erkennung,
      adresszusatz: k.adresszusatz,
      strasse: k.strasse,
      plz: k.plz,
      ort: k.ort,
      land: k.land,
      ...wegeSpalten(kontaktwege(k)),
      ustId: k.ustId,
      steuernummer: k.steuernummer,
      leitwegId: k.leitwegId,
      gln: k.gln,
      iban: konto?.iban,
      bic: konto?.bic,
      kontoinhaber: konto?.kontoinhaber,
      bankname: konto?.bezeichnung,
      zahlungsziel: k.paymentTermDays,
      ...(ort && {
        lieferName: ort.name === k.name ? "" : ort.name,
        lieferZusatz: ort.adresszusatz ?? "",
        lieferStrasse: ort.strasse,
        lieferPlz: ort.plz,
        lieferOrt: ort.ort,
        lieferLand: ort.land,
      }),
      tags: k.tags.map((tag) => tag.name).join(", "),
      debitorNr: k.debitorNr,
      kreditorNr: k.kreditorNr,
      notiz: k.notizen.join("\n\n"),
      ...personSpalten(erste),
    },
    ...weitere.map((person) => ({ ...erkennung, ...personSpalten(person) })),
  ];
}

const rolle = (k: Contact) => (k.isCustomer && k.isSupplier ? "Kunde und Lieferant" : k.isSupplier ? "Lieferant" : "Kunde");
