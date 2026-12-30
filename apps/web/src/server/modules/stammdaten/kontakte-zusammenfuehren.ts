import {
  bevorzugteIban,
  emailText,
  kontaktBankverbindungen,
  type KommunikationArt,
  type KommunikationEintrag,
  kontaktwege,
  MAX_KOMMUNIKATION_JE_ART,
  MAX_KONTAKT_BANKVERBINDUNGEN,
  mitBankverbindung,
  telefonText,
} from "@haben/core";
import { eq, inArray } from "drizzle-orm";
import { fuerLieferung, fuerRechnung, type WeitereAnschrift } from "../../../lib/empfaenger.ts";
import { MAX_LIEFERANSCHRIFTEN } from "../../../lib/invoice.ts";
import { withActor } from "../../db/actor.ts";
import { db, schema, type Db, type Tx } from "../../db/index.ts";
import { kontaktangaben as angabenTabelle } from "../../db/openbuch/kontakte.ts";
import { melden } from "../webhooks/index.ts";
import { ContactError } from "./contact-feldpruefung.ts";
import { type Anzahl, BLEIBT, umhaengen, WANDERT, zaehlen } from "./kontakte-umhaengen.ts";
import { type Stand, uebernommeneWerte, vergleich, type VergleichsFeld, type VergleichsZeile } from "./kontakte-vergleich.ts";
import { kontaktangaben, kontaktangabenSpeichern } from "./kontaktangaben.ts";
import { customerNumberLocked } from "./kundennummer-sperre.ts";
import { lockLedgerAccounts } from "./reserved-ledger-accounts.ts";
import { lieferantennameLernen } from "./lieferant-suchen.ts";
import { mahnplanUebernehmen } from "./mahnplan.ts";
import { vorgabenUebernehmen } from "./zahlungsbedingungen.ts";

/*
 * Zwei Kontakte zusammenführen: Einer bleibt, der andere geht archiviert in ihm auf. Entwürfe, Ansprechpartner, Notizen und
 * Unterlagen wandern (kontakte-umhaengen.ts), festgeschriebene Belege behalten ihren Kontakt und ihre gedruckte Anschrift und
 * zählen über `zusammengefuehrt_in` zum bleibenden. Rückgängig machen lässt sich das nicht.
 */

const { contacts } = schema;

async function stand(id: string, client: Db | Tx = db): Promise<Stand> {
  const [contact] = await client.select().from(contacts).where(eq(contacts.id, id));
  if (!contact) throw new ContactError("Kontakt nicht gefunden.");
  const angaben = await kontaktangaben(id, client);
  if (angaben.systemkontakt) throw new ContactError("Die Laufkundschaft steht für viele Kunden und lässt sich nicht zusammenführen.");
  if (angaben.zusammengefuehrtIn) throw new ContactError(`„${contact.name}“ ist schon mit einem anderen Kontakt zusammengeführt.`);
  const { letterheadProfiles: m, bankverbindungen: k } = schema;
  const [marke] = contact.letterheadProfileId ? await client.select({ name: m.name }).from(m).where(eq(m.id, contact.letterheadProfileId)) : [];
  const [konto] = contact.bankverbindungId ? await client.select({ name: k.bezeichnung }).from(k).where(eq(k.id, contact.bankverbindungId)) : [];
  return { ...contact, ...angaben, markenprofil: marke?.name ?? "", zahlungskonto: konto?.name ?? "" };
}

/** Personenkonten, die schon in einem DATEV-Export standen: Dort bleiben sie bei ihrem Kontakt, auf beiden Seiten */
async function festePersonenkonten(ids: string[], client: Db | Tx = db): Promise<{ contactId: string; rolle: "debitor" | "kreditor"; nummer: number }[]> {
  const p = schema.datevPersonenkonten;
  return client.select({ contactId: p.contactId, rolle: p.rolle, nummer: p.nummer }).from(p).where(inArray(p.contactId, ids));
}

export interface ZusammenfuehrenSeite {
  id: string;
  name: string;
  rollen: string;
  kundennummer: string | null;
  archiviert: boolean;
  wandert: Anzahl[];
  bleibt: Anzahl[];
  /** Schon exportiert, etwa „DATEV-Debitor 10001“; mit ihnen auch die Belege des Kontakts */
  personenkonten: string[];
}

const seite = async (k: Stand, fest: Awaited<ReturnType<typeof festePersonenkonten>>): Promise<ZusammenfuehrenSeite> => ({
  id: k.id,
  name: k.name,
  rollen: [k.isCustomer && "Kunde", k.isSupplier && "Lieferant"].filter(Boolean).join(" und "),
  kundennummer: k.kundennummer,
  archiviert: k.archivedAt !== null,
  wandert: await zaehlen(WANDERT, k.id),
  bleibt: await zaehlen(BLEIBT, k.id),
  personenkonten: fest.filter((p) => p.contactId === k.id).map((p) => `DATEV-${p.rolle === "debitor" ? "Debitor" : "Kreditor"} ${p.nummer}`),
});

/** Beide Kontakte nebeneinander, ohne etwas zu ändern */
export async function zusammenfuehrenVorschau(
  a: string,
  b: string,
): Promise<{ a: ZusammenfuehrenSeite; b: ZusammenfuehrenSeite; unterschiede: VergleichsZeile[] }> {
  if (a === b) throw new ContactError("Wähle zwei verschiedene Kontakte.");
  const [einer, anderer] = await Promise.all([stand(a), stand(b)]);
  const fest = await festePersonenkonten([a, b]);
  return { a: await seite(einer, fest), b: await seite(anderer, fest), unterschiede: vergleich(einer, anderer, new Set(fest.map((p) => p.rolle))) };
}

const hoechstens = (anzahl: number, max: number, was: string) => {
  if (anzahl > max) throw new ContactError(`Zusammen hätten sie ${anzahl} ${was}, höchstens ${max} sind möglich. Lösche vorher welche an einem der beiden.`);
};

const ART_TEXT: Record<KommunikationArt, string> = { email: "E-Mail-Adressen", telefon: "Telefonnummern", webseite: "Webseiten" };

function alleKontaktwege(ziel: Stand, quelle: Stand): KommunikationEintrag[] {
  const wege = kontaktwege(ziel);
  const bekannt = new Set(wege.map((w) => `${w.art} ${w.wert.toLowerCase()}`));
  const alle = [...wege, ...kontaktwege(quelle).filter((w) => !bekannt.has(`${w.art} ${w.wert.toLowerCase()}`))];
  for (const art of ["email", "telefon", "webseite"] as const) hoechstens(alle.filter((w) => w.art === art).length, MAX_KOMMUNIKATION_JE_ART, ART_TEXT[art]);
  return alle;
}

function alleBankverbindungen(ziel: Stand, quelle: Stand) {
  const bisher = [...kontaktBankverbindungen(ziel)];
  const bekannt = new Set(bisher.map((b) => b.iban));
  const hatBevorzugte = bevorzugteIban(bisher) !== "";
  const alle = kontaktBankverbindungen(quelle)
    .filter((b) => !bekannt.has(b.iban))
    .reduce(
      (liste, b) => (b.aktiv ? mitBankverbindung(liste, { ...b, bevorzugt: b.bevorzugt && !hatBevorzugte }) : liste.concat({ ...b, bevorzugt: false })),
      bisher,
    );
  hoechstens(alle.length, MAX_KONTAKT_BANKVERBINDUNGEN, "Bankverbindungen");
  return { bankverbindungen: alle, iban: bevorzugteIban(alle) };
}

const ort = ({ vorgabe: _vorgabe, ...anschrift }: WeitereAnschrift) =>
  JSON.stringify(
    Object.entries(anschrift)
      .filter(([, wert]) => wert)
      .sort(),
  );

/** Die Vorgabe für Lieferung und Rechnung bleibt je die des bleibenden Kontakts, wenn er eine hat */
function alleAnschriften(ziel: Stand, quelle: Stand): WeitereAnschrift[] {
  const bekannt = new Set(ziel.lieferanschriften.map(ort));
  const vergeben = ziel.lieferanschriften.filter((a) => a.vorgabe);
  const frei = (a: WeitereAnschrift) => !vergeben.some((v) => (fuerLieferung(v) && fuerLieferung(a)) || (fuerRechnung(v) && fuerRechnung(a)));
  const neu = quelle.lieferanschriften.filter((a) => !bekannt.has(ort(a))).map((a) => ({ ...a, vorgabe: a.vorgabe && frei(a) }));
  hoechstens(ziel.lieferanschriften.length + neu.length, MAX_LIEFERANSCHRIFTEN, "weitere Anschriften");
  return [...ziel.lieferanschriften, ...neu];
}

/** Hat der bleibende keine Kundennummer, bekommt er die des anderen, solange sie in keiner Belegnummer steckt */
async function kundennummerUebernehmen(tx: Tx, ziel: Stand, quelle: Stand): Promise<string | null> {
  if (ziel.kundennummer || !quelle.kundennummer || (await customerNumberLocked(tx, quelle.id))) return ziel.kundennummer;
  await tx.update(contacts).set({ kundennummer: null }).where(eq(contacts.id, quelle.id));
  return quelle.kundennummer;
}

/**
 * `quelle` geht in `ziel` auf. `vonQuelle` nennt die Felder, die von ihr gelten; ohne Angabe füllt sie nur, was am
 * bleibenden Kontakt fehlt. Beide Zeilen sind bis zum Ende gesperrt, in fester Reihenfolge gegen Verklemmungen.
 */
export async function kontakteZusammenfuehren(
  actor: string,
  { ziel: zielId, quelle: quelleId, vonQuelle }: { ziel: string; quelle: string; vonQuelle?: VergleichsFeld[] | undefined },
): Promise<{ id: string }> {
  if (zielId === quelleId) throw new ContactError("Wähle zwei verschiedene Kontakte.");
  return withActor(actor, async (tx) => {
    await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(inArray(contacts.id, [zielId, quelleId]))
      .orderBy(contacts.id)
      .for("update");
    const [ziel, quelle] = [await stand(zielId, tx), await stand(quelleId, tx)];
    if (ziel.archivedAt) throw new ContactError(`„${ziel.name}“ ist archiviert. Stelle den Kontakt zuerst wieder her.`);
    const fest = new Set((await festePersonenkonten([zielId, quelleId], tx)).map((p) => p.rolle));
    const { person, steuernummer, gln, ...werte } = uebernommeneWerte(ziel, quelle, vonQuelle, fest);
    // Eine Nummer trägt immer nur ein Kontakt: erst am alten lösen, dann am bleibenden eintragen
    const nummern = (["debitorNr", "kreditorNr"] as const).filter((spalte) => werte[spalte] != null);
    if (nummern.length > 0) {
      await lockLedgerAccounts(tx, [zielId, quelleId]);
      await tx
        .update(contacts)
        .set(Object.fromEntries(nummern.map((spalte) => [spalte, null])))
        .where(eq(contacts.id, quelleId));
    }
    const kommunikation = alleKontaktwege(ziel, quelle);
    await tx
      .update(contacts)
      .set({
        ...werte,
        ...alleBankverbindungen(ziel, quelle),
        kommunikation,
        email: emailText(kommunikation),
        telefon: telefonText(kommunikation),
        lieferanschriften: alleAnschriften(ziel, quelle),
        kundennummer: await kundennummerUebernehmen(tx, ziel, quelle),
        isCustomer: ziel.isCustomer || quelle.isCustomer,
        isSupplier: ziel.isSupplier || quelle.isSupplier,
      })
      .where(eq(contacts.id, zielId));
    await kontaktangabenSpeichern(tx, zielId, { person, steuernummer, gln, name: werte.name ?? ziel.name });
    await vorgabenUebernehmen(tx, zielId, quelleId);
    await mahnplanUebernehmen(tx, zielId, quelleId);
    await umhaengen(tx, quelleId, zielId);
    // Rechnungen unter dem Namen, der jetzt wegfällt, gehören weiter zu diesem Lieferanten (lieferant-suchen.ts)
    if (ziel.isSupplier || quelle.isSupplier) for (const name of [ziel.name, quelle.name]) await lieferantennameLernen(tx, zielId, name);
    await tx
      .insert(angabenTabelle)
      .values({ id: quelleId, zusammengefuehrtIn: zielId, datevKontakt: zielId })
      .onConflictDoUpdate({ target: angabenTabelle.id, set: { zusammengefuehrtIn: zielId, datevKontakt: zielId } });
    await tx
      .update(contacts)
      .set({ archivedAt: quelle.archivedAt ?? new Date() })
      .where(eq(contacts.id, quelleId));
    await melden(tx, "kontakt.geaendert", zielId);
    await melden(tx, "kontakt.geaendert", quelleId);
    return { id: zielId };
  });
}
