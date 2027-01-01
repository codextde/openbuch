import { and, eq, isNotNull, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { withActor } from "../../db/actor.ts";
import { db, schema } from "../../db/index.ts";
import { KONTEN_OHNE_BANK } from "../../db/openbuch/konten-ohne-geld.ts";
import { UEBERWEISUNG_ARTEN, ueberweisungVermerke, zahlungskonten } from "../../db/openbuch/zahlungen.ts";
import { sichtDerAnfrage } from "../../rechte/sicht.ts";
import { today } from "../../today.ts";
import { type erledigtSchema, erledigteSchluessel, erledigtSchreiben } from "./erledigt.ts";
import { abbuchungOhneReferenz, hindernisImAuszug } from "./klaerung.ts";
import { vorbereiteteZahlungen } from "./liste.ts";
import { mitStandAmBeleg, nurEineErzeugung, ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";
import { bestaetigtVerschieden, postenSchluessel, verschiedeneMerken, verschiedeneVergessen } from "./verschieden.ts";
import { ZahlungError } from "./zahlung-error.ts";

export const erzeugtFilterSchema = z.object({
  suche: z.string().trim().max(100).optional(),
  konto: z.uuid().optional(),
  art: z.enum(UEBERWEISUNG_ARTEN).optional(),
  von: z.iso.date().optional(),
  bis: z.iso.date().optional(),
});

/** So viele zeigt die Liste auf einmal; Suche und Filter finden auch die übrigen */
export const ERZEUGT_LIMIT = 300;

const muster = (text: string) => `%${text.replace(/[\\%_]/g, (zeichen) => `\\${zeichen}`)}%`;

/** Erzeugte Überweisungen, jede für sich, neueste zuerst */
export async function erzeugteUeberweisungen(filter: z.output<typeof erzeugtFilterSchema>): Promise<UeberweisungPosten[]> {
  const { suche, konto, art, von, bis } = filter;
  const bedingungen: SQL[] = [
    ...(sichtDerAnfrage()("lohn") ? [] : [sql`not u.lohn`]),
    ...(konto ? [sql`t.bank_account_id = ${konto}`] : []),
    ...(art ? [sql`u.art = ${art}`] : []),
    ...(von ? [sql`u.ausfuehrung >= ${von}::date`] : []),
    ...(bis ? [sql`u.ausfuehrung <= ${bis}::date`] : []),
    ...(suche
      ? [
          sql`(u.empfaenger ilike ${muster(suche)} or u.zweck ilike ${muster(suche)} or u.iban ilike ${muster(suche.replace(/\s+/g, ""))} or u.end_to_end_id ilike ${muster(suche)})`,
        ]
      : []),
  ];
  return mitStandAmBeleg(await ueberweisungPosten(and(...bedingungen) ?? sql`true`, { limit: ERZEUGT_LIMIT }));
}

export const vermerkSchema = z.object({ endToEndId: z.string().min(1).max(35), vermerk: z.enum(["offen", "ausgefuehrt", "nicht_ausgefuehrt"]) });

/** Ist seit der Überweisung eine Zahlung zugeordnet? Sonst wäre ihr Betrag mit „Ausgeführt“ sofort wieder zu überweisen */
async function zahlungZugeordnet({ documentId, steuer, erzeugtAm }: UeberweisungPosten): Promise<boolean> {
  const vatReturnId = steuer?.startsWith("ust:") ? steuer.slice("ust:".length) : null;
  if (!documentId && !vatReturnId) return true;
  const [row] = await db.execute<{ da: boolean }>(sql`
    select exists (select 1 from allocations z
      where (z.document_id in (select id from documents where id = ${documentId} or replaces_document_id = ${documentId}) or z.vat_return_id = ${vatReturnId})
        and z.reverses_id is null and z.created_at > ${erzeugtAm.toISOString()}
        and not exists (select 1 from allocations r where r.reverses_id = z.id)) as da`);
  return row!.da;
}

/** Warum „nicht ausgeführt“ nicht stimmen kann oder noch nicht feststeht; danach ist der Betrag wieder offen */
async function nichtAusgefuehrtHindernis(posten: UeberweisungPosten, now: Date): Promise<string | null> {
  const sammler = await ueberweisungPosten(sql`u.transfer_id = ${posten.transferId}`);
  const summe = sammler.reduce((s, p) => s + p.betrag, 0);
  const abbuchung = { kontoId: posten.kontoId, seit: today(posten.erzeugtAm), summe, einzeln: [{ betrag: posten.betrag, iban: posten.iban }] };
  // Ob eine Datei je hochgeladen wurde, weiß nur die Person; einen Auftrag hat die Bank angenommen
  return posten.auftrag ? hindernisImAuszug({ ...abbuchung, ausfuehrung: posten.ausfuehrung, posten: [posten] }, now) : abbuchungOhneReferenz(abbuchung);
}

/** Hält fest, ob die Bank eine Überweisung ausgeführt hat, oder nimmt das zurück; was im Kontoauszug steht, ist ausgeführt */
export async function ausfuehrungVermerken(actor: string, { endToEndId, vermerk }: z.output<typeof vermerkSchema>, now = new Date()): Promise<void> {
  const [posten] = await ueberweisungPosten(sql`u.end_to_end_id = ${endToEndId}`);
  if (!posten || (posten.lohn && !sichtDerAnfrage()("lohn"))) throw new ZahlungError("Diese Überweisung gibt es nicht.");
  if (posten.stand === "gefunden") throw new ZahlungError("Die Überweisung steht im Kontoauszug und ist damit ausgeführt.");
  if (posten.stand === "zurueck") throw new ZahlungError("Das Geld ist zurückgekommen, die Überweisung zählt nicht als bezahlt.");
  // Solange ein Auftrag läuft oder unklar ist, entscheidet nur sein eigener Ablauf (auftrag-abschliessen.ts)
  if (posten.auftrag && !["angenommen", "ausgefuehrt"].includes(posten.auftrag))
    throw new ZahlungError("Diese Überweisung gehört zu einem Auftrag an die Bank. Schließe ihn unter Überweisungen › An die Bank ab.");
  if (vermerk === "ausgefuehrt" && !(await zahlungZugeordnet(posten)))
    throw new ZahlungError("Ordne die Abbuchung zuerst im Bankabgleich zu. Bis dahin zählt der Betrag als unterwegs und wird nicht noch einmal überwiesen.");
  const hindernis = vermerk === "nicht_ausgefuehrt" ? await nichtAusgefuehrtHindernis(posten, now) : null;
  if (hindernis) throw new ZahlungError(hindernis);
  await withActor(actor, async (tx) => {
    await tx
      .insert(ueberweisungVermerke)
      .values({ endToEndId, nichtAusgefuehrt: vermerk === "nicht_ausgefuehrt", ausgefuehrt: vermerk === "ausgefuehrt", createdBy: actor });
    if (vermerk === "nicht_ausgefuehrt") await verschiedeneVergessen(tx, [postenSchluessel(posten)]);
  });
}

/** „Als überwiesen vermerken“: nimmt eine Zahlung aus der Liste, die nie im Bankabgleich auftaucht (erledigt.ts) */
export async function alsUeberwiesenVermerken(actor: string, { key, betrag, teil = betrag }: z.output<typeof erledigtSchema>, now = new Date()): Promise<void> {
  await withActor(actor, async (tx) => {
    await nurEineErzeugung(tx);
    const zeile = (await vorbereiteteZahlungen(now)).find((x) => x.key === key);
    if (!zeile || zeile.betrag !== betrag) throw new ZahlungError("Diese Überweisung hat sich gerade geändert. Lade die Seite neu.");
    // Je Schlüssel gilt der letzte Eintrag: Ein Lohn steht wieder da, wenn erst ein Teil vermerkt ist oder ein anderer zurückging
    const bisher = (await erledigteSchluessel([key], tx)).get(key) ?? 0;
    await erledigtSchreiben(tx, actor, { schluessel: key, titel: zeile.titel, untertitel: zeile.untertitel, betrag: teil + bisher });
  });
}

export const verschiedenSchema = z.object({ key: z.string().min(1).max(200), mit: z.array(z.string().min(1).max(200)).min(1).max(50) });

/** „Das sind zwei verschiedene Rechnungen“: Danach fragt keine der beiden mehr nach der anderen */
export async function alsVerschiedenMerken(actor: string, { key, mit }: z.output<typeof verschiedenSchema>, now = new Date()): Promise<void> {
  const zeile = (await vorbereiteteZahlungen(now)).find((x) => x.key === key);
  const verschieden = await bestaetigtVerschieden([key]);
  if (!zeile || !mit.every((x) => verschieden(key, x) || zeile.paare?.some((p) => p.mit === x)))
    throw new ZahlungError("Diese Überweisung hat sich gerade geändert. Lade die Seite neu.");
  await withActor(actor, (tx) =>
    verschiedeneMerken(
      tx,
      actor,
      mit.map((x) => [key, x] as const),
    ),
  );
}

/** Bankkonten, von denen Überweisungen abgehen können, mit ihrer Einstellung zur Sammelbuchung */
export async function zahlungskontenListe() {
  const a = schema.bankAccounts;
  const rows = await db
    .select({
      id: a.id,
      name: a.name,
      iban: a.iban,
      purpose: a.purpose,
      excludedAt: a.excludedAt,
      closedOn: a.closedOn,
      sammelbuchung: zahlungskonten.sammelbuchung,
    })
    .from(a)
    .leftJoin(zahlungskonten, eq(zahlungskonten.id, a.id))
    .where(isNotNull(a.iban))
    .orderBy(a.name);
  return rows
    .filter((k) => !KONTEN_OHNE_BANK.includes(k.id) && k.purpose !== "zahlungsdienstleister" && k.purpose !== "kreditkarte" && !k.closedOn && !k.excludedAt)
    .map(({ id, name, iban, purpose, sammelbuchung }) => ({ id, name, iban: iban!, purpose, sammelbuchung: sammelbuchung ?? false }));
}

export async function sammelbuchungSetzen(actor: string, { id, sammelbuchung }: { id: string; sammelbuchung: boolean }): Promise<void> {
  await withActor(actor, (tx) =>
    tx
      .insert(zahlungskonten)
      .values({ id, sammelbuchung })
      .onConflictDoUpdate({ target: zahlungskonten.id, set: { sammelbuchung, updatedAt: new Date() } }),
  );
}
