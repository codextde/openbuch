import { type Cents, datumText, formatEuro } from "@haben/core";
import { type SQL, sql } from "drizzle-orm";
import { db } from "../../db/index.ts";
import { today } from "../../today.ts";
import { auftragsartenJeKonto, umsaetzeBis } from "../bank/index.ts";
import { klaerbarAb, type Zahlungsauftrag } from "./auftrag-stand.ts";
import { geholteDauerauftraege } from "./dauerauftrag-liste.ts";
import { ueberweisungPosten, type UeberweisungPosten } from "./posten.ts";
import { NICHT_ZUGEORDNET } from "./schon-bezahlt.ts";

/*
 * Wann „nicht ausgeführt“ erlaubt ist: Danach ist derselbe Betrag wieder zu überweisen. Deshalb müssen die Umsätze bis über
 * den Ausführungstag hinaus da sein und dürfen keine passende Abbuchung zeigen, auch keine ohne Referenz oder als eine Summe.
 * Ob es einen Dauerauftrag gibt, sagt die Liste der Bank.
 */

interface Abbuchung {
  kontoId: string;
  /** Ab diesem Tag kann die Bank gebucht haben */
  seit: string;
  /** Summe des Auftrags oder der Datei: So bucht die Bank einen Sammler */
  summe: Cents;
  einzeln: readonly { betrag: Cents; iban: string }[];
}

/** Passt zur Summe eines Sammlers oder zu einer einzelnen Überweisung; nennt die Bank keine IBAN, genügt der Betrag */
const passt = (betrag: SQL, iban: SQL, { summe, einzeln }: Abbuchung): SQL => sql`(${einzeln.length > 1 ? sql`${betrag} = ${-summe}` : sql`false`} or exists (
  select 1 from jsonb_to_recordset(${JSON.stringify(einzeln)}::text::jsonb) as z(betrag bigint, iban text)
   where ${betrag} = -z.betrag and replace(coalesce(${iban}, ''), ' ', '') in ('', z.iban)))`;

/** Die Bank hat eine passende Abbuchung angekündigt, aber noch nicht gebucht */
async function vorgemerkt(abbuchung: Abbuchung): Promise<string | null> {
  const [treffer] = await db.execute<{ betrag: string }>(sql`
    select -v.amount as betrag from bank_pending_transactions v
     where v.bank_account_id = ${abbuchung.kontoId} and ${passt(sql`v.amount`, sql`v.pending_counterparty_iban`, abbuchung)} limit 1`);
  return treffer ? `Die Bank hat eine Abbuchung über ${formatEuro(Number(treffer.betrag))} vorgemerkt, das passt dazu. Warte, bis sie gebucht ist.` : null;
}

/** Eine Abbuchung, die passt, aber weder eine Referenz trägt noch zugeordnet ist, gebucht oder vorgemerkt */
export async function abbuchungOhneReferenz(abbuchung: Abbuchung): Promise<string | null> {
  const [treffer] = await db.execute<{ tag: string; betrag: string }>(sql`
    select x.booking_date as tag, -x.amount as betrag from bank_transactions x
     where x.bank_account_id = ${abbuchung.kontoId} and x.booking_date >= ${abbuchung.seit}
       and ${passt(sql`x.amount`, sql`x.counterparty_iban`, abbuchung)} and ${NICHT_ZUGEORDNET}
     order by x.booking_date limit 1`);
  if (!treffer) return vorgemerkt(abbuchung);
  return `Am ${datumText(treffer.tag)} sind ${formatEuro(Number(treffer.betrag))} abgegangen, das passt dazu. Gehört die Abbuchung zu etwas anderem, ordne sie zuerst im Bankabgleich zu.`;
}

/** Reichen die Umsätze über den Ausführungstag hinaus und zeigen keine Abbuchung? null, wenn nichts gegen „nicht ausgeführt“ spricht */
export async function hindernisImAuszug(
  abbuchung: Abbuchung & { ausfuehrung: string; posten: readonly UeberweisungPosten[] },
  now: Date,
): Promise<string | null> {
  const { ausfuehrung, kontoId, posten } = abbuchung;
  if (posten.some((p) => p.stand === "gefunden" || p.stand === "zurueck"))
    return "Mindestens eine Überweisung steht im Kontoauszug, die Bank hat den Auftrag also ausgeführt.";
  if (today(now) < ausfuehrung) return `Die Bank führt erst am ${datumText(ausfuehrung)} aus. Vorher zeigt kein Umsatz, ob sie es tut.`;
  const ab = klaerbarAb(ausfuehrung);
  const bis = await umsaetzeBis(kontoId);
  if (!bis || bis < ab)
    return `Rufe zuerst am ${datumText(ab)} oder danach die Umsätze des Kontos ab. Erst dann ist der Bankarbeitstag nach der Ausführung ganz zu sehen und damit, ob die Bank ausgeführt hat.`;
  return abbuchungOhneReferenz(abbuchung);
}

/** So lange nach dem Senden kann ein Dauerauftrag in der Liste der Bank noch fehlen */
const WARTEN_MS = 15 * 60 * 1000;

/** undefined: Die Bank gibt keine Liste heraus, dann entscheiden die Umsätze */
async function hindernisInDerListe(actor: string, auftrag: Zahlungsauftrag, unklarSeit: Date): Promise<string | null | undefined> {
  const { bankAccountId, art, summe, dauerauftrag } = auftrag;
  if (!(await auftragsartenJeKonto()).get(bankAccountId)?.includes("dauerauftraege")) return undefined;
  const liste = geholteDauerauftraege(actor, bankAccountId);
  if (!liste || liste.am.getTime() - unklarSeit.getTime() < WARTEN_MS)
    return "Hole zuerst die Daueraufträge dieses Kontos von der Bank, frühestens 15 Minuten nach dem Senden. Erst ihre Liste zeigt, was gilt.";
  if (art === "dauerauftrag_loeschen")
    return liste.dauerauftraege.some((d) => d.auftragsnummer === dauerauftrag!.auftragsnummer)
      ? null
      : "Die Bank führt diesen Dauerauftrag nicht mehr, das Löschen hat also geklappt. Wähle „Ausgeführt“.";
  return liste.dauerauftraege.some((d) => d.iban === dauerauftrag!.iban && d.betrag === summe)
    ? "In der Liste der Bank steht ein Dauerauftrag an diese IBAN über diesen Betrag. Wähle „Ausgeführt“ oder lösche ihn dort."
    : null;
}

/** Warum sich ein unklarer Auftrag noch nicht als „nicht ausgeführt“ schließen lässt; null, wenn nichts dagegen spricht */
export async function klaerungsHindernis(actor: string, auftrag: Zahlungsauftrag, unklarSeit: Date, now: Date): Promise<string | null> {
  if (auftrag.dauerauftrag) {
    const hindernis = await hindernisInDerListe(actor, auftrag, unklarSeit);
    if (hindernis !== undefined) return hindernis;
    if (auftrag.art === "dauerauftrag_loeschen") return null;
  }
  const posten = auftrag.transferId ? await ueberweisungPosten(sql`u.transfer_id = ${auftrag.transferId}`) : [];
  const { bankAccountId: kontoId, summe } = auftrag;
  // Bei einer späteren Freigabe zählt der Tag, an dem der Auftrag hinausging
  const ausfuehrung = posten[0]?.ausfuehrung ?? auftrag.ausfuehrung;
  const einzeln = auftrag.dauerauftrag ? [{ betrag: summe, iban: auftrag.dauerauftrag.iban }] : posten.map(({ betrag, iban }) => ({ betrag, iban }));
  return hindernisImAuszug({ kontoId, seit: today(auftrag.createdAt), summe, einzeln, ausfuehrung, posten }, now);
}
