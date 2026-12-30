import { ACCOUNTS, type Kontenrahmen, saldoSeite, toCsv, type Zeitraum } from "@haben/core";
import { and, asc, gte, inArray, lte, ne } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { buchungstext } from "../../rechte/sicht.ts";
import { datevVorgaenge } from "../auswertungen/index.ts";
import { accountName, ledgerRangeVonBis, saldenlisteMitVortrag } from "../buchhaltung/index.ts";
import { loadCompany, wirtschaftsjahrEinstellung } from "../stammdaten/index.ts";
import { sourceLabel } from "./export-bookings.ts";
import { groupBy } from "./group-by.ts";

/*
 * Alle Kontenblätter eines Zeitraums in einer Datei (SB-119): je Sachkonto oder je Kunde und Lieferant mit Eröffnung und laufendem Saldo.
 * Die Salden der Sachkonten sind die der Saldenliste.
 */

interface Bewegung {
  konto: string;
  kontenrahmen: Kontenrahmen;
  buchung: string;
  datum: string;
  text: string;
  quelle: string;
  gegenkonto: string;
  beleg: string;
  kontaktId: string | null;
  soll: number;
  haben: number;
}

/** Buchungszeilen bis `bis` in der Reihenfolge des Kontenblatts, ohne die Eröffnung (sie steht im Anfangssaldo der Saldenliste) */
async function bewegungen(bis: string, ab?: string): Promise<Bewegung[]> {
  const { journalEntries: e, journalLines: l } = schema;
  const buchungen = await db
    .select()
    .from(e)
    .where(and(lte(e.date, bis), ab ? gte(e.date, ab) : undefined, ab ? ne(e.sourceType, "eroeffnung") : undefined))
    .orderBy(asc(e.date), asc(e.createdAt), asc(e.id));
  if (buchungen.length === 0) return [];
  const zeilen = await db
    .select({ id: l.id, entryId: l.entryId, account: l.account, debit: l.debit, credit: l.credit })
    .from(l)
    .where(
      inArray(
        l.entryId,
        db
          .select({ id: e.id })
          .from(e)
          .where(and(lte(e.date, bis), ab ? gte(e.date, ab) : undefined)),
      ),
    )
    .orderBy(asc(l.id));
  const jeBuchung = groupBy(zeilen, (z) => z.entryId);
  const vorgaenge = await datevVorgaenge(buchungen);
  return buchungen.flatMap((b) => {
    const eigene = jeBuchung.get(b.id) ?? [];
    const vorgang = vorgaenge.get(b.sourceId);
    return eigene.map((z) => ({
      konto: z.account,
      kontenrahmen: b.kontenrahmen as Kontenrahmen,
      buchung: b.id,
      datum: b.date,
      text: buchungstext(b.description),
      quelle: sourceLabel(b.sourceType),
      gegenkonto: [...new Set(eigene.map((g) => g.account).filter((konto) => konto !== z.account))].join(", "),
      beleg: vorgang?.voucher ?? "",
      kontaktId: vorgang?.contactId ?? null,
      soll: z.debit,
      haben: z.credit,
    }));
  });
}

type Kontakt = Pick<typeof schema.contacts.$inferSelect, "id" | "name" | "kundennummer" | "lieferantennummer">;

async function kontakte(ids: (string | null)[]): Promise<Map<string, Kontakt>> {
  const gesucht = [...new Set(ids.filter((id) => id !== null))];
  if (gesucht.length === 0) return new Map();
  const { id, name, kundennummer, lieferantennummer } = schema.contacts;
  const zeilen = await db.select({ id, name, kundennummer, lieferantennummer }).from(schema.contacts).where(inArray(id, gesucht));
  return new Map(zeilen.map((k) => [k.id, k]));
}

const saldo = (betrag: number) => [Math.abs(betrag), saldoSeite(betrag)] as const;

/** Je Sachkonto eine Eröffnungszeile und seine Buchungen; wirft LedgerError, wenn der Zeitraum über ein Wirtschaftsjahr hinausgeht */
export async function kontenblaetterCsv({ von, bis }: Zeitraum): Promise<string> {
  const range = ledgerRangeVonBis(wirtschaftsjahrEinstellung(await loadCompany()), { von, bis });
  const [salden, zeilen] = [await saldenlisteMitVortrag(range), await bewegungen(bis, von)];
  const partner = await kontakte(zeilen.map((z) => z.kontaktId));
  const jeKonto = groupBy(zeilen, (z) => `${z.kontenrahmen}|${z.konto}`);
  const ausgabe = salden.flatMap(({ kontenrahmen, account, eroeffnung }) => {
    const name = accountName(kontenrahmen, account);
    // let: laufender Saldo
    let stand = eroeffnung;
    return [
      [account, name, von, "Eröffnung", "", "", "", "", ...saldo(eroeffnung), "", ""],
      ...(jeKonto.get(`${kontenrahmen}|${account}`) ?? []).map((z) => {
        stand += z.soll - z.haben;
        const kontakt = z.kontaktId ? partner.get(z.kontaktId) : undefined;
        return [account, name, z.datum, z.text, z.beleg, z.gegenkonto, z.soll || "", z.haben || "", ...saldo(stand), kontakt?.name ?? "", z.quelle];
      }),
    ];
  });
  return toCsv([
    ["Konto", "Bezeichnung", "Datum", "Buchungstext", "Belegnummer", "Gegenkonto", "Soll", "Haben", "Saldo", "S/H", "Geschäftspartner", "Herkunft"],
    ...ausgabe,
  ]);
}

const OHNE_KONTAKT = "Ohne Kontakt";

/**
 * Forderungen und Verbindlichkeiten je Kunde und Lieferant. Der Anfangssaldo zählt alle früheren Buchungen: Was offen bleibt, gilt über
 * das Jahr hinaus; die Eröffnung nach einem Umzug hat keinen Kontakt und steht unter „Ohne Kontakt“.
 */
export async function kontaktkontenCsv({ von, bis }: Zeitraum): Promise<string> {
  const rolle = (z: Bewegung) =>
    z.konto === ACCOUNTS[z.kontenrahmen].forderungen ? "Kunde" : z.konto === ACCOUNTS[z.kontenrahmen].verbindlichkeiten ? "Lieferant" : null;
  const zeilen = (await bewegungen(bis)).filter((z) => rolle(z) !== null);
  const partner = await kontakte(zeilen.map((z) => z.kontaktId));
  const gruppen = [...groupBy(zeilen, (z) => `${rolle(z)}|${z.kontaktId ?? ""}`).values()]
    .map((eigene) => {
      const art = rolle(eigene[0]!)!;
      const kontakt = eigene[0]!.kontaktId ? partner.get(eigene[0]!.kontaktId) : undefined;
      const vorher = eigene.filter((z) => z.datum < von);
      return {
        art,
        nummer: (art === "Kunde" ? kontakt?.kundennummer : kontakt?.lieferantennummer) ?? "",
        name: kontakt?.name ?? OHNE_KONTAKT,
        eroeffnung: vorher.reduce((s, z) => s + z.soll - z.haben, 0),
        zeilen: eigene.filter((z) => z.datum >= von),
      };
    })
    .filter((g) => g.eroeffnung !== 0 || g.zeilen.length > 0)
    .sort((a, b) => a.art.localeCompare(b.art) || a.name.localeCompare(b.name, "de") || a.nummer.localeCompare(b.nummer));
  const ausgabe = gruppen.flatMap((g) => {
    // let: laufender Saldo
    let stand = g.eroeffnung;
    return [
      [g.art, g.nummer, g.name, von, "Eröffnung", "", "", "", "", "", ...saldo(g.eroeffnung), ""],
      ...g.zeilen.map((z) => {
        stand += z.soll - z.haben;
        return [g.art, g.nummer, g.name, z.datum, z.text, z.beleg, z.konto, z.gegenkonto, z.soll || "", z.haben || "", ...saldo(stand), z.quelle];
      }),
    ];
  });
  return toCsv([
    ["Art", "Nummer", "Name", "Datum", "Buchungstext", "Belegnummer", "Konto", "Gegenkonto", "Soll", "Haben", "Saldo", "S/H", "Herkunft"],
    ...ausgabe,
  ]);
}
