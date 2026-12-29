import {
  anzeigename,
  gruppierteIban,
  KOMMUNIKATION_ZWECKE,
  type KommunikationEintrag,
  kontaktBankverbindungen,
  kontaktwege,
  mitBankverbindung,
  type Personenname,
} from "@haben/core";
import type { ImportPerson } from "@haben/import";
import type { ContactPerson } from "./contact-persons.ts";
import type { Contact, ContactInput } from "./contacts.ts";
import type { GepruefteZeile, ImportKontakt } from "./kontakt-import.ts";
import type { Kontaktangaben } from "./kontaktangaben.ts";

/*
 * Was eine Zeile der Datei an einem vorhandenen Kontakt ändert (docs/csv-import.md › Vorhandene Kontakte aktualisieren). Es
 * zählen nur gefüllte Zellen: Nichts wird geleert, Rollen, Tags, Anschriften und Personen kommen nur dazu.
 */

export interface VorhandenerKontakt {
  contact: Contact & Pick<Kontaktangaben, "person" | "steuernummer" | "gln">;
  personen: ContactPerson[];
  notizen: string[];
  tags: string[];
}

/** Vorher und nachher eines Felds, wie die Vorschau es zeigt; leer = nichts angegeben */
export interface FeldAenderung {
  feld: string;
  vorher: string;
  nachher: string;
}

export interface KontaktAenderung {
  id: string;
  /** Stand des Kontakts beim Planen; hat ihn seither jemand gespeichert, scheitert das Übernehmen */
  version: number;
  eingabe: ContactInput;
  neuePersonen: ImportPerson[];
  geaendertePersonen: { id: string; person: ImportPerson }[];
  notiz: string;
  aenderungen: FeldAenderung[];
  /** Was die Datei nennt und der Import trotzdem lässt */
  hinweise: string[];
}

type Zeile = GepruefteZeile & { value: ImportKontakt };

/** Der Kontakt, wie er ist; was hier fehlt, lässt das Speichern unverändert */
const bisherigeEingabe = (c: Contact): ContactInput => ({
  kundennummer: c.kundennummer ?? "",
  lieferantennummer: c.lieferantennummer ?? "",
  name: c.name,
  adresszusatz: c.adresszusatz,
  strasse: c.strasse,
  plz: c.plz,
  ort: c.ort,
  land: c.land,
  ustId: c.ustId,
  leitwegId: c.leitwegId,
  defaultFormat: c.defaultFormat,
  language: c.language,
  unsereLieferantennummer: c.unsereLieferantennummer,
  isCustomer: c.isCustomer,
  isSupplier: c.isSupplier,
  kommunikation: kontaktwege(c),
});

const gleich = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Je Art und Zweck ersetzt die Datei, was am Kontakt steht; andere Zwecke bleiben, auch eine Adresse, die dort schon einen anderen hat */
function neueKontaktwege(bisher: KommunikationEintrag[], datei: readonly KommunikationEintrag[]): KommunikationEintrag[] {
  const gruppe = (e: KommunikationEintrag) => `${e.art} ${e.zweck}`;
  const ersetzt = new Set(datei.map(gruppe));
  const bleibt = bisher.filter((e) => !ersetzt.has(gruppe(e)));
  const neu = datei.filter((e) => !bleibt.some((b) => b.art === e.art && gleich(b.wert, e.wert)));
  // Nur, was woanders schon steht: Dann behält die Gruppe ihre Einträge
  const leer = new Set([...ersetzt].filter((g) => !neu.some((e) => gruppe(e) === g)));
  return [...bisher.filter((e) => bleibt.includes(e) || leer.has(gruppe(e))), ...neu];
}

const wegName = ({ art, zweck }: KommunikationEintrag) => {
  const zweckText = (KOMMUNIKATION_ZWECKE[art] as Record<string, string>)[zweck] ?? zweck;
  return art === "webseite" ? "Webseite" : `${art === "email" ? "E-Mail" : "Telefon"} (${zweckText})`;
};

function wegAenderungen(vorher: KommunikationEintrag[], nachher: KommunikationEintrag[]): FeldAenderung[] {
  const text = (liste: KommunikationEintrag[], feld: string) =>
    liste
      .filter((e) => wegName(e) === feld)
      .map((e) => e.wert)
      .join(", ");
  return [...new Set([...vorher, ...nachher].map(wegName))].map((feld) => ({ feld, vorher: text(vorher, feld), nachher: text(nachher, feld) }));
}

/**
 * Eine andere IBAN als die hinterlegte kommt als weitere dazu: Wohin überwiesen wird, ändert keine Datei. Eine deaktivierte
 * bleibt es, weil jemand sie bewusst abgeschaltet hat, etwa nach einem Betrugsversuch.
 */
function neueBankverbindungen({ contact }: VorhandenerKontakt, { zusatz }: Zeile) {
  const bisher = [...kontaktBankverbindungen(contact)];
  const neu = zusatz.bankverbindung;
  if (!neu) return { bisher, danach: bisher, hinweise: [] };
  if (bisher.some((b) => b.iban === neu.iban && !b.aktiv)) {
    return { bisher, danach: bisher, hinweise: [`IBAN ${gruppierteIban(neu.iban)} ist am Kontakt deaktiviert und bleibt es`] };
  }
  return { bisher, danach: mitBankverbindung(bisher, { ...neu, bevorzugt: false }), hinweise: [] };
}

const bankText = (liste: ReturnType<typeof kontaktBankverbindungen>) =>
  liste.map((b) => [gruppierteIban(b.iban), b.bic, b.kontoinhaber, b.bezeichnung].filter(Boolean).join(", ")).join(" · ");

function neueAnschriften({ contact }: VorhandenerKontakt, { zusatz: { lieferanschrift: neu } }: Zeile) {
  const da = !neu || contact.lieferanschriften.some((a) => gleich(a.strasse, neu.strasse) && gleich(a.plz, neu.plz) && gleich(a.ort, neu.ort));
  return da ? null : neu;
}

const teile = (p: Personenname | null) => (p ? [p.anrede, p.titel, p.vorname, p.nachname].filter(Boolean).join(" ") : "");

/**
 * Der Name aus der Datei. Nennt sie zu einer Firma nur eine Person, bleibt der Name, und die Person kommt als
 * Ansprechpartner dazu.
 */
function neuerName({ contact }: VorhandenerKontakt, { value, zusatz, gefuellt }: Zeile): { name?: string; person?: Personenname | null; dazu: ImportPerson[] } {
  if (gefuellt.has("firma")) return gleich(contact.name, value.eingabe.name) ? { dazu: [] } : { name: value.eingabe.name, person: null, dazu: [] };
  const { person } = zusatz;
  if (!person || (teile(contact.person) === teile(person) && gleich(contact.name, value.eingabe.name))) return { dazu: [] };
  if (!contact.person && !gleich(contact.name, value.eingabe.name)) return { dazu: [{ person, funktion: "", telefon: "", email: "" }] };
  return { name: value.eingabe.name, person, dazu: [] };
}

function personenAbgleich(vorhanden: readonly ContactPerson[], personen: readonly ImportPerson[]) {
  const zuordnung = personen.map((person) => ({ person, alt: vorhanden.find((p) => gleich(p.name, anzeigename(person.person))) }));
  return {
    neu: zuordnung.flatMap(({ person, alt }) => (alt ? [] : [person])),
    geaendert: zuordnung.flatMap(({ person, alt }) =>
      alt && (["telefon", "email", "funktion"] as const).some((feld) => person[feld] && person[feld] !== alt[feld])
        ? [
            {
              id: alt.id,
              person: { ...person, telefon: person.telefon || alt.telefon, email: person.email || alt.email, funktion: person.funktion || alt.funktion },
            },
          ]
        : [],
    ),
  };
}

const TEXTFELDER = [
  ["lieferantennummer", "Lieferantennummer"],
  ["adresszusatz", "Adresszusatz"],
  ["strasse", "Straße"],
  ["plz", "PLZ"],
  ["ort", "Ort"],
  ["land", "Land"],
  ["ustId", "USt-IdNr."],
  ["leitwegId", "Leitweg-ID"],
] as const;

const rollen = (c: { isCustomer: boolean; isSupplier: boolean }) => [c.isCustomer && "Kunde", c.isSupplier && "Lieferant"].filter(Boolean).join(" und ");

/** Alles, was die Zeile ändert; `aenderungen` ist leer, wenn der Kontakt schon so dasteht */
export function kontaktAenderung(vorhanden: VorhandenerKontakt, zeile: Zeile): KontaktAenderung {
  const { contact } = vorhanden;
  const { eingabe: datei, notiz } = zeile.value;
  const { gefuellt } = zeile;
  const bisher = bisherigeEingabe(contact);
  const texte = Object.fromEntries(TEXTFELDER.flatMap(([key]) => (gefuellt.has(key) && datei[key] ? [[key, datei[key]]] : [])));
  const { dazu, ...name } = neuerName(vorhanden, zeile);
  const bank = neueBankverbindungen(vorhanden, zeile);
  const anschrift = neueAnschriften(vorhanden, zeile);
  const tags = (datei.tags ?? []).filter((tag) => !vorhanden.tags.some((t) => gleich(t, tag)));
  const personen = personenAbgleich(vorhanden.personen, [...zeile.value.personen, ...dazu]);
  const neueNotiz = notiz && !vorhanden.notizen.includes(notiz) ? notiz : "";
  const eingabe: ContactInput = {
    ...bisher,
    ...texte,
    ...name,
    kundennummer: contact.kundennummer ?? datei.kundennummer,
    // Rollen kommen aus der Spalte „Rolle“ oder aus einer Nummer; die Vorgabe „Kunde“ einer Datei ohne beides zählt nicht
    ...(["rolle", "kundennummer", "lieferantennummer", "debitorNr", "kreditorNr"].some((key) => gefuellt.has(key))
      ? { isCustomer: contact.isCustomer || datei.isCustomer, isSupplier: contact.isSupplier || datei.isSupplier }
      : {}),
    ...(contact.debitorNr === null && datei.debitorNr ? { debitorNr: datei.debitorNr } : {}),
    ...(contact.kreditorNr === null && datei.kreditorNr ? { kreditorNr: datei.kreditorNr } : {}),
    ...(datei.steuernummer ? { steuernummer: datei.steuernummer } : {}),
    ...(datei.gln ? { gln: datei.gln } : {}),
    ...(datei.paymentTermDays == null ? {} : { paymentTermDays: datei.paymentTermDays }),
    kommunikation: neueKontaktwege(kontaktwege(contact), zeile.zusatz.kommunikation),
    bankverbindungen: bank.danach,
    ...(anschrift ? { lieferanschriften: [...contact.lieferanschriften, { ...anschrift, vorgabe: false }] } : {}),
    ...(tags.length > 0 ? { tags: [...vorhanden.tags, ...tags] } : {}),
  };
  const nach = { ...contact, ...eingabe };
  const bisherigerName = teile(contact.person) || contact.name;
  const zahl = (wert: number | null | undefined) => (wert == null ? "" : String(wert));
  const paare: [string, string, string][] = [
    ["Name", bisherigerName, name.name === undefined ? bisherigerName : teile(name.person ?? null) || name.name],
    ["Kundennummer", contact.kundennummer ?? "", eingabe.kundennummer],
    ...TEXTFELDER.map(([key, label]): [string, string, string] => [label, contact[key] ?? "", eingabe[key] ?? ""]),
    ["Steuernummer", contact.steuernummer, nach.steuernummer],
    ["GLN", contact.gln, nach.gln],
    ["Rolle", rollen(contact), rollen({ isCustomer: eingabe.isCustomer ?? true, isSupplier: eingabe.isSupplier ?? false })],
    ["Debitor", zahl(contact.debitorNr), zahl(nach.debitorNr)],
    ["Kreditor", zahl(contact.kreditorNr), zahl(nach.kreditorNr)],
    ["Zahlungsziel in Tagen", zahl(contact.paymentTermDays), zahl(nach.paymentTermDays)],
    ["Bankverbindung", bankText(bank.bisher), bankText(bank.danach)],
    ["Lieferanschrift", "", anschrift ? `${anschrift.name}, ${anschrift.strasse}, ${anschrift.plz} ${anschrift.ort}` : ""],
    ["Tags", tags.length > 0 ? vorhanden.tags.join(", ") : "", tags.length > 0 ? [...vorhanden.tags, ...tags].join(", ") : ""],
    ["Notiz", "", neueNotiz],
    ["Ansprechpartner", "", [...personen.neu, ...personen.geaendert.map((p) => p.person)].map((p) => anzeigename(p.person)).join(", ")],
  ];
  const alle = [
    ...paare.map(([feld, vorher, nachher]) => ({ feld, vorher, nachher })),
    ...wegAenderungen(kontaktwege(contact), eingabe.kommunikation as KommunikationEintrag[]),
  ];
  return {
    id: contact.id,
    version: contact.version,
    eingabe,
    neuePersonen: personen.neu,
    geaendertePersonen: personen.geaendert,
    notiz: neueNotiz,
    aenderungen: alle.filter((a) => a.vorher !== a.nachher),
    hinweise: bank.hinweise,
  };
}
