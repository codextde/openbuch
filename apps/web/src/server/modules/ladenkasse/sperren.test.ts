import { beforeEach, describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { eroeffne, laden, lea, verkaufe } from "./test/laden.ts";

/* Was die Datenbank selbst verhindert, auch wenn eine spätere Fassung des Programms es versuchte */

const ANHAENGBAR = [
  "tage",
  "abschluesse",
  "vorgaenge",
  "tse_schritte",
  "positionen",
  "streichungen",
  "zahlversuche",
  "ausfaelle",
  "ausfall_enden",
  "bons",
  "bon_steuern",
  "bon_zahlungen",
  "buchungen",
  "sicherungen",
  "mitteilungen",
  "tse_pruefungen",
  "nachtraege",
];

describe.skipIf(!testDatabaseUrl)("Sperren der Ladenkasse (Postgres)", { timeout: 120_000 }, () => {
  const l = laden();
  beforeEach(() => eroeffne(l), 60_000);

  it("lässt an Belegen, Abschlüssen und ihren Zeilen nichts ändern, löschen oder leeren", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    const { tagId } = await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 5_00 }, l.jetzt);
    expect(tagId).toBeTruthy();
    for (const kurz of ANHAENGBAR) {
      const name = `openbuch_ladenkasse_${kurz}`;
      const tabelle = l.sql(name);
      await expect(l.sql`truncate ${tabelle} cascade`, name).rejects.toThrow("darf nicht geleert werden");
      const [{ anzahl } = { anzahl: 0 }] = await l.sql<{ anzahl: number }[]>`select count(*)::int as anzahl from ${tabelle}`;
      if (anzahl === 0) continue;
      const [spalte] = await l.sql<{ name: string }[]>`select column_name as name from information_schema.columns
        where table_schema = 'public' and table_name = ${name} order by ordinal_position limit 1`;
      await expect(l.sql`delete from ${tabelle}`, name).rejects.toThrow("darf nur ergänzt werden");
      await expect(l.sql`update ${tabelle} set ${l.sql(spalte!.name)} = ${l.sql(spalte!.name)}`, name).rejects.toThrow("darf nur ergänzt werden");
    }
  });

  it("hält Seriennummer, Umgebung und Schlüssel der TSE und der Kasse fest", async () => {
    await expect(l.sql`update openbuch_ladenkasse_tse set umgebung = 'test'`).rejects.toThrow("stehen fest");
    await expect(l.sql`update openbuch_ladenkasse_tse set seriennummer = ${"0".repeat(64)}`).rejects.toThrow("stehen fest");
    await expect(l.sql`delete from openbuch_ladenkasse_tse`).rejects.toThrow();
    await expect(l.sql`update openbuch_ladenkassen set seriennummer = 'OB-AAAAAAAAAAAA'`).rejects.toThrow("stehen fest");
    await expect(l.sql`delete from openbuch_ladenkassen`).rejects.toThrow("nicht löschen");
  });

  it("gibt es keine Kasse ohne eingerichtete TSE", async () => {
    const neu = (tse: string | null) => l.sql`insert into openbuch_ladenkassen (name, seriennummer, tse_id, tse_kennung, art, created_by)
      values ('Zweite', 'OB-BBBBBBBBBBBB', ${tse}, gen_random_uuid(), 'pc', 'x')`;
    await expect(neu(null)).rejects.toThrow();
    const [halb] = await l.sql<
      { id: string }[]
    >`insert into openbuch_ladenkasse_tse (art, name, ciphertext, created_by) values ('fiskaly', 'Halb', '\\x00', 'x') returning id`;
    await expect(neu(halb!.id)).rejects.toThrow("keine eingerichtete TSE");
    // Auch eine fertige TSE muss für genau diese Kasse schon signiert haben
    await expect(neu(l.tseId)).rejects.toThrow("noch nichts signiert");
  });

  describe("ein Beleg ohne Signatur", () => {
    const DATEN = "Beleg^0.00_4.20_0.00_0.00_0.00^4.20:Bar";
    /** Ein bezahlter Vorgang an der Software vorbei, wie ihn ein Angreifer oder ein Fehler erzeugen könnte */
    async function bezahlt() {
      const erster = await verkaufe(l, [{ artikelId: l.brot }]);
      const id = crypto.randomUUID();
      await l.sql`insert into openbuch_ladenkasse_vorgaenge (id, kasse_id, tag_id, tse_id, nummer, art, begonnen_am, bediener_id, bediener)
        select ${id}, kasse_id, tag_id, tse_id, nummer + 1, 'verkauf', now(), 'x', 'x' from openbuch_ladenkasse_vorgaenge where id = ${erster}`;
      await l.sql`insert into openbuch_ladenkasse_positionen (id, vorgang_id, zeile, gv_typ, text, einheit, menge, einzelpreis, betrag, steuer, erfasst_am)
        values (gen_random_uuid(), ${id}, 1, 'Umsatz', 'Brot', 'Stk', 1000, 420, 420, 'ermaessigt', now())`;
      await l.sql`insert into openbuch_ladenkasse_zahlversuche (vorgang_id, ergebnis, summe, zahlungen, vorgangsdaten, beendet_am, created_by)
        values (${id}, 'beleg', 420, '[]'::jsonb, ${DATEN}, now(), 'x')`;
      return { erster, id };
    }
    const bon = (id: string, schritt: string | null, ausfall: string | null) => l.sql`
      insert into openbuch_ladenkasse_bons (vorgang_id, ergebnis, beendet_am, summe, vorgangsdaten, schritt_id, ausfall_id, created_by)
      values (${id}, 'beleg', now(), 420, ${DATEN}, ${schritt}, ${ausfall}, 'x')`;

    it("entsteht nicht, auch nicht mit der Signatur eines anderen Belegs", async () => {
      const { erster, id } = await bezahlt();
      await expect(bon(id, null, null)).rejects.toThrow("weder eine Signatur noch einen belegten Ausfall");
      const [fremd] = await l.sql<{ schritt_id: string }[]>`select schritt_id from openbuch_ladenkasse_bons where vorgang_id = ${erster}`;
      await expect(bon(id, fremd!.schritt_id, null)).rejects.toThrow("keine Signatur der TSE");
    });

    it("entsteht nicht mit einem Ausfall, den kein gescheiterter Aufruf belegt", async () => {
      const { id } = await bezahlt();
      const [gelungen] = await l.sql<{ id: string; tse_id: string }[]>`select id, tse_id from openbuch_ladenkasse_tse_schritte where gelungen limit 1`;
      // Ein Ausfall von Hand, belegt mit einem Aufruf, der gelungen ist
      await expect(
        l.sql`insert into openbuch_ladenkasse_ausfaelle (tse_id, schritt_id, beginn, grund) values (${gelungen!.tse_id}, ${gelungen!.id}, now(), 'von Hand')`,
      ).rejects.toThrow("belegt kein Aufruf");
      // Ein echter Ausfall eines anderen Vorgangs gilt für diesen nicht: Die TSE war hier nie gefragt
      const [schritt] = await l.sql<
        { id: string }[]
      >`insert into openbuch_ladenkasse_tse_schritte (vorgang_id, tse_id, kennung, schritt, gelungen, begonnen_am, beendet_am, fehler)
        select vorgang_id, tse_id, kennung, 'ende', false, now(), now(), 'weg' from openbuch_ladenkasse_tse_schritte where id = ${gelungen!.id} returning id`;
      const [ausfall] = await l.sql<{ id: string }[]>`insert into openbuch_ladenkasse_ausfaelle (tse_id, schritt_id, beginn, grund)
        values (${gelungen!.tse_id}, ${schritt!.id}, now(), 'weg') returning id`;
      await expect(bon(id, null, ausfall!.id)).rejects.toThrow("weder eine Signatur noch einen belegten Ausfall");
    });
  });

  it("nimmt eine abgelehnte Anfrage nie als Ausfall", async () => {
    await verkaufe(l, [{ artikelId: l.brot }]);
    const [schritt] = await l.sql<{ id: string; tse_id: string }[]>`
      insert into openbuch_ladenkasse_tse_schritte (vorgang_id, tse_id, kennung, schritt, gelungen, abgelehnt, begonnen_am, beendet_am, fehler)
        select vorgang_id, tse_id, kennung, 'ende', false, true, now(), now(), 'falsche PIN' from openbuch_ladenkasse_tse_schritte limit 1 returning id, tse_id`;
    await expect(
      l.sql`insert into openbuch_ladenkasse_ausfaelle (tse_id, schritt_id, beginn, grund) values (${schritt!.tse_id}, ${schritt!.id}, now(), 'falsche PIN')`,
    ).rejects.toThrow("ausgefallen ist sie nicht");
  });

  it("vergibt Nummern lückenlos und nimmt keinen Vorgang in einen abgeschlossenen Tag", async () => {
    const id = await verkaufe(l, [{ artikelId: l.brot }]);
    const neu = (
      nummer: number,
    ) => l.sql`insert into openbuch_ladenkasse_vorgaenge (id, kasse_id, tag_id, tse_id, nummer, art, begonnen_am, bediener_id, bediener)
      select gen_random_uuid(), kasse_id, tag_id, tse_id, ${nummer}, 'verkauf', now(), 'x', 'x' from openbuch_ladenkasse_vorgaenge where id = ${id}`;
    await expect(neu(3)).rejects.toThrow("erwartet 2");
    await expect(neu(1)).rejects.toThrow("erwartet 2");
    await l.kasse.schliesseAb(lea, { kasseId: l.kasseId }, l.jetzt);
    await expect(neu(2)).rejects.toThrow("abgeschlossen");
  });

  it("verlangt, dass Steuern, Zahlungen und Zeilen die Summe ergeben", async () => {
    await expect(
      l.sql.begin(async (tx) => {
        await verkaufe(l, [{ artikelId: l.brot }]);
        await tx`insert into openbuch_ladenkasse_bon_zahlungen (vorgang_id, zeile, art, name, betrag) select vorgang_id, 2, 'Bar', 'Bar', 100 from openbuch_ladenkasse_bons`;
      }),
    ).rejects.toThrow("Der Beleg geht nicht auf");
  });
});
