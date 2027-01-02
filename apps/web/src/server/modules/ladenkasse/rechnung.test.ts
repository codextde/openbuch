import { ACCOUNTS } from "@haben/core";
import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { echterBeleg, eroeffne, laden, lea } from "./test/laden.ts";
import { rechnung } from "./test/rechnung.ts";

/* Rechnungen an der Kasse: gefunden nur mit Nummer und Betrag, bar bezahlt und bar erstattet, beides signiert */

describe.skipIf(!testDatabaseUrl)("Rechnungen an der Ladenkasse (Postgres)", { timeout: 180_000 }, () => {
  const l = laden();
  const heute = "2027-01-04";
  const saldo = async (konto: string) =>
    (await l.sql<{ n: number }[]>`select coalesce(sum(debit - credit), 0)::int as n from journal_lines where account = ${konto}`)[0]!.n;
  const kassiere = (invoiceId: string, betrag: number, auszahlen = false) =>
    l.kasse.kassiereRechnung(lea, { id: crypto.randomUUID(), kasseId: l.kasseId, invoiceId, betrag, auszahlen }, l.jetzt);
  const nummer = async (id: string) => (await l.sql<{ number: string }[]>`select number from invoices where id = ${id}`)[0]!.number;

  it("nennt Namen und offenen Betrag nur, wer Nummer und Betrag der Rechnung kennt", async () => {
    await eroeffne(l);
    const id = await rechnung();
    const nr = await nummer(id);
    const suche = (betrag: number, was = nr) => l.kasse.sucheRechnung({ nummer: was, betrag });
    expect(await suche(119_00)).toEqual({ id, nummer: nr, kunde: expect.stringContaining("Gasthof Muster"), offen: 119_00, auszahlen: false });
    // Ein falscher Betrag und eine falsche Nummer klingen gleich: Sonst ließen sich Nummern durchprobieren
    const fehler = async (arbeit: Promise<unknown>) =>
      String(await arbeit.catch((error: unknown) => error))
        .replaceAll(nr, "…")
        .replaceAll("2027-9999", "…");
    expect(await fehler(suche(1))).toBe(await fehler(suche(119_00, "2027-9999")));
    expect(await fehler(suche(1))).not.toContain("Gasthof");
    await kassiere(id, 19_00);
    expect(await suche(119_00)).toMatchObject({ offen: 100_00 });
    expect(await suche(100_00)).toMatchObject({ offen: 100_00 });
  });

  it.each([
    { versteuerung: "ist", daten: "Beleg^-119.00_0.00_0.00_0.00_0.00^-119.00:Bar" },
    { versteuerung: "soll", daten: "Beleg^0.00_0.00_0.00_0.00_-119.00^-119.00:Bar" },
  ] as const)("erstattet eine Stornorechnung bar über die TSE und bucht sie sofort: $versteuerung", async ({ versteuerung, daten }) => {
    await eroeffne(l, { versteuerung });
    const k = ACCOUNTS.SKR03;
    const invoiceId = await rechnung();
    await kassiere(invoiceId, 119_00);
    const { cancelInvoice } = await import("../rechnungen/index.ts");
    await cancelInvoice(lea.id, invoiceId, heute);
    const [posten] = await l.bank.offeneErstattungen();
    expect(await l.kasse.sucheRechnung({ nummer: posten!.number, betrag: 119_00 })).toMatchObject({ id: posten!.id, offen: 119_00, auszahlen: true });
    // Von Hand geht das Geld nicht mehr aus der Kasse
    const vonHand = { invoiceId: posten!.id, date: heute, amount: 119_00 };
    await expect(l.bank.erstatteBar(lea.id, vonHand, heute)).rejects.toThrow("Bargeld an Kunden zahlst du über die Ladenkasse „Tresen“ zurück");
    await expect(l.bank.erstatteBar(lea.id, { ...vonHand, date: "2027-01-03" }, heute)).rejects.toMatchObject({ felder: ["nachtrag"] });
    await expect(kassiere(posten!.id, 120_00, true)).rejects.toThrow("offen");
    const { vorgangId } = await kassiere(posten!.id, 119_00, true);
    const bon = await echterBeleg(l, vorgangId);
    expect(bon).toMatchObject({ art: "rechnung", summe: -119_00, rechnung: posten!.number });
    expect(bon.tse!.vorgangsdaten).toBe(daten);
    expect(await l.sql`select distinct gv_typ from openbuch_ladenkasse_positionen where vorgang_id = ${vorgangId}`).toMatchObject([{ gv_typ: "Auszahlung" }]);
    expect(await l.bank.offeneErstattungen()).toEqual([]);
    expect([await saldo(k.kasse), await saldo(k.ust[1900]), await saldo(k.erloese[1900])]).toEqual([0, 0, 0]);
    // Zurück geht auch das nur mit einem Storno an der Kasse
    const [zeile] = await l.sql<{ id: string }[]>`select id from cash_entries where amount < 0`;
    await expect(l.bank.reverseCashEntry(lea.id, zeile!.id, heute)).rejects.toThrow("Storniere dort den Beleg 2");
    await l.kasse.storniere(lea, { id: crypto.randomUUID(), vorgangId, grund: "Doch überwiesen" }, l.jetzt);
    expect(await saldo(k.kasse)).toBe(119_00);
    expect(await l.bank.offeneErstattungen()).toHaveLength(1);
    expect(await l.kasse.schliesseAb(lea, { kasseId: l.kasseId, gezaehlt: 119_00 }, l.jetzt)).toMatchObject({ differenz: 0, buchungsfehler: null });
    expect(await l.kasse.offeneBuchungen()).toEqual([]);
  });

  it("listet eine Erstattung aus der Zeit vor der Kasse, die jemand mit einem Grund nachträgt", async () => {
    await eroeffne(l);
    const invoiceId = await rechnung();
    await l.bank.createCashInvoiceEntry(lea.id, { invoiceId, date: "2027-01-03", amount: 119_00, nachtrag: "Quittungsblock" }, heute);
    const { cancelInvoice } = await import("../rechnungen/index.ts");
    await cancelInvoice(lea.id, invoiceId, "2027-01-03");
    const [posten] = await l.bank.offeneErstattungen();
    await l.bank.erstatteBar(lea.id, { invoiceId: posten!.id, date: "2027-01-03", amount: 119_00, nachtrag: "Auch aus dem Block" }, heute);
    expect((await l.bank.ladenbuch.nebenDerLadenkasse()).map((z) => [z.betrag, z.art])).toEqual([
      [119_00, "nachtrag"],
      [-119_00, "nachtrag"],
    ]);
  });
});
