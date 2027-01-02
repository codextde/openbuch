import { type Kassenbon, KASSEN_STEUERN, type Kontenrahmen, type Rechtsform, type VerkaufsSteuer } from "@haben/core";
import type postgres from "postgres";
import { afterAll, afterEach, beforeAll, beforeEach, expect, vi } from "vitest";
import { leeren, setupTestDb } from "../../../test-db.ts";
import { pruefeSignatur } from "../signatur/pruefen.ts";
import { beginntMitDaten, fangeFiskalyAb, type TestFiskaly, testFiskaly } from "./fiskaly.ts";
import { ausstellerZertifikat, testaussteller } from "./signieren.ts";

/* Ein Laden für Tests: Firma, Artikel, TSE beim nachgebauten fiskaly und eine Kasse. Alle Daten sind erfunden */

/** Nur in Tests gilt dieser Aussteller als bekannt; im Programm steht er nicht, und keine Einstellung bringt ihn hinein */
export const bekannteCa = testaussteller("Bekannte Test-CA");
vi.doMock("../tse/aussteller.ts", () => ({ AUSSTELLER: [{ name: bekannteCa.name, zertifikat: ausstellerZertifikat(bekannteCa) }] }));

export const lea = { id: "test-user", name: "Lea Muster" };

export interface Laden {
  sql: postgres.Sql;
  kasse: typeof import("../index.ts");
  bank: typeof import("../../bank/index.ts");
  fiskaly: TestFiskaly;
  kasseId: string;
  tseId: string;
  brot: string;
  kerze: string;
  /** Uhrzeit der Kasse; die TSE im Test geht gleich */
  jetzt: Date;
}

const zeit = (tag: string, uhr = "10:00") => new Date(`${tag}T${uhr}:00+01:00`);

/** Hooks für eine describe-Gruppe: frische Datenbank und nachgebautes fiskaly je Test */
export function laden(umgebung: "LIVE" | "TEST" = "LIVE"): Laden {
  const l = { jetzt: zeit("2027-01-04") } as Laden;
  const offen = { zurueck: () => {} };
  beforeAll(async () => {
    l.sql = await setupTestDb();
    l.kasse = await import("../index.ts");
    l.bank = await import("../../bank/index.ts");
  }, 60_000);
  afterAll(async () => {
    await l.sql?.end();
  });
  beforeEach(async () => {
    l.jetzt = zeit("2027-01-04");
    l.fiskaly = testFiskaly({ umgebung, exportSofort: true, aussteller: bekannteCa });
    l.fiskaly.stelle(() => l.jetzt);
    offen.zurueck = fangeFiskalyAb(l.fiskaly);
    await leeren(
      l.sql,
    )`truncate openbuch_ladenkassen, openbuch_ladenkasse_tse, openbuch_tageseinnahmen, journal_lines, journal_entries, allocations, bank_transactions,
      cash_entries, invoice_taxes, invoice_lines, invoices, invoice_number_counters, vat_returns, contacts, articles, company cascade`;
  }, 60_000);
  afterEach(() => {
    offen.zurueck();
    expect(beginntMitDaten(l.fiskaly.anfragen)).toEqual([]);
  });
  return l;
}

export interface Firma {
  kontenrahmen?: Kontenrahmen;
  versteuerung?: "soll" | "ist";
  rechtsform?: Rechtsform;
  kleinunternehmer?: boolean;
}

/** Firma, zwei Artikel, TSE und Kasse, in Betrieb seit dem 04.01.2027 */
export async function eroeffne(
  l: Laden,
  { kontenrahmen = "SKR03", versteuerung = "ist", rechtsform = "einzelunternehmen", kleinunternehmer = false }: Firma = {},
) {
  await l.sql`insert into company (id, name, strasse, plz, ort, email, telefon, steuernummer, ust_id, bundesland, iban, versteuerung, kontenrahmen, rechtsform, kleinunternehmer)
    values (1, 'Hofladen Muster', 'Dorfstraße 1', '12345', 'Musterstadt', 'laden@example.com', '+49 30 1', '12/345/67890', '', 'BE', 'DE89370400440532013000', ${versteuerung},
      ${kontenrahmen}, ${rechtsform}, ${kleinunternehmer})`;
  const artikel = (name: string, preis: number, satz: number, gtin: string) => l.sql<{ id: string }[]>`
    insert into articles (number, description, unit, unit_price, tax_rate, price_includes_tax, gtin)
    values (${name.slice(0, 3)}, ${name}, 'Stk', ${preis}, ${satz}, true, ${gtin}) returning id`;
  l.brot = (await artikel("Roggenbrot", 4_20, 700, "4006381333931"))[0]!.id;
  l.kerze = (await artikel("Kerze", 9_90, 1900, ""))[0]!.id;
  const zugang = { apiKey: l.fiskaly.apiKey, apiSecret: "test_secret" };
  const { umgebung } = await l.kasse.pruefeFiskalyZugang(zugang);
  l.tseId = (await l.kasse.legeFiskalyTseAn(lea.id, { name: "TSE Laden", ...zugang, umgebung })).id;
  l.kasseId = (await l.kasse.legeKasseAn(lea.id, { tseId: l.tseId, name: "Tresen", art: "tablet", geraet: "iPad" }, l.jetzt)).id;
}

/** Der Vorgang, wie fiskaly ihn kennt: unter der Kennung vom Server, nie unter der vom Bildschirm */
export async function beiFiskaly(l: Laden, vorgangId: string) {
  const [row] = await l.sql<{ kennung: string }[]>`select tse_kennung as kennung from openbuch_ladenkasse_vorgaenge where id = ${vorgangId}`;
  return [...l.fiskaly.tss.values()].flatMap((tss) => tss.transaktionen.get(row!.kennung) ?? [])[0];
}

/** Stellt Uhr und Tag, für die nächsten Aufrufe */
export const stelle = (l: Laden, tag: string, uhr?: string) => {
  l.jetzt = zeit(tag, uhr);
};

type Ware = { artikelId: string } | { text: string; betrag: number; steuer: VerkaufsSteuer };

export async function erfasse(l: Laden, waren: readonly Ware[], vorgangId: string = crypto.randomUUID()): Promise<string> {
  for (const ware of waren) {
    const was = "artikelId" in ware ? { art: "artikel" as const, artikelId: ware.artikelId } : { art: "frei" as const, ...ware };
    await l.kasse.erfasse(lea, { kasseId: l.kasseId, vorgangId, position: { id: crypto.randomUUID(), was } }, l.jetzt);
  }
  return vorgangId;
}

export async function summe(l: Laden, vorgangId: string): Promise<number> {
  const [row] = await l.sql<
    { summe: number }[]
  >`select coalesce(sum(betrag), 0)::int as summe from openbuch_ladenkasse_positionen p where vorgang_id = ${vorgangId}
    and not exists (select 1 from openbuch_ladenkasse_streichungen s where s.position_id = p.id)`;
  return row!.summe;
}

/** Ein ganzer Verkauf: erfassen, bezahlen, Beleg prüfen */
export async function verkaufe(l: Laden, waren: readonly Ware[], zahlart: "bar" | "karte" = "bar"): Promise<string> {
  const vorgangId = await erfasse(l, waren);
  await l.kasse.bezahle(lea.id, { vorgangId, zahlart, summe: await summe(l, vorgangId) }, l.jetzt);
  await echterBeleg(l, vorgangId);
  return vorgangId;
}

/** Rechnet die Signatur des Belegs nach und vergleicht Datensatz, Summe und Steuern; jeder Beleg jedes Tests geht hier durch */
export async function echterBeleg(l: Laden, vorgangId: string): Promise<Kassenbon> {
  const bon = await l.kasse.ladeKassenbon(vorgangId);
  expect(bon.tse).not.toBeNull();
  expect(pruefeSignatur(bon.tse!)).toBe("gueltig");
  expect(bon.tse!.kasse).toBe(bon.kasse.seriennummer);
  const [art, steuern = "", zahlungen = ""] = bon.tse!.vorgangsdaten.split("^");
  expect(art).toBe(bon.abgebrochen ? "AVBelegabbruch" : "Beleg");
  const cent = (text: string) => Math.round(Number(text) * 100);
  const felder = [0, 0, 0, 0, 0];
  for (const s of bon.steuern) felder[KASSEN_STEUERN[s.steuer].feld]! += s.brutto;
  expect(steuern.split("_").map(cent)).toEqual(felder);
  expect(
    zahlungen
      .split("_")
      .filter(Boolean)
      .reduce((s, z) => s + cent(z.split(":")[0]!), 0),
  ).toBe(bon.summe);
  return bon;
}
