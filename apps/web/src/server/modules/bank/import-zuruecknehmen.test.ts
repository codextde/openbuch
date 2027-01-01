import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { actor, umgebung } from "../auswertungen/test-korrektur-ausbuchung.ts";
import { umsatzMit } from "../auswertungen/test-umsatz.ts";
import { listDateiImporte, nimmImportZurueck } from "./import-zuruecknehmen.ts";

/** Import einer Auszugsdatei zurücknehmen. Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Import zurücknehmen (Postgres)", { timeout: 180_000 }, () => {
  const u = umgebung();
  const csv = (vorzeichen = "", mehr: string[][] = [], filename = "auszug.csv") => {
    const zeilen = [
      ["01.10.26", "Lieferant Beispiel", "Rechnung 17", `${vorzeichen}119,00`],
      ["02.10.26", "Papierhandel", "Toner", `${vorzeichen}45,90`],
      ["02.10.26", "Papierhandel", "Toner", `${vorzeichen}45,90`],
      ...mehr,
    ];
    const kopf = `"Girokonto";"DE12 1203 0000 1234 5678 90"\n""\n"Buchungsdatum";"Wertstellung";"Status";"Zahlungspflichtige*r";"Zahlungsempfänger*in";"Verwendungszweck";"Umsatztyp";"IBAN";"Betrag (€)";"Gläubiger-ID";"Mandatsreferenz";"Kundenreferenz"\n`;
    const text = zeilen.map(([tag, name, zweck, betrag]) =>
      [tag, tag, "Gebucht", name, "Testfirma", zweck, "Eingang", "", betrag, "", "", ""].map((c) => `"${c}"`).join(";"),
    );
    return { bytes: new TextEncoder().encode(`\uFEFF${kopf}${text.join("\n")}\n`), filename };
  };
  const importieren = async (datei = csv()) => {
    const { accountId, added } = await u.bank.importStatement(actor, datei, null);
    const [neueste] = await listDateiImporte(accountId);
    return { accountId, added, importId: neueste!.id };
  };
  const umsaetze = (accountId: string) =>
    u.sql<{ id: string; amount: number; verrechnet: boolean }[]>`
      select id, amount::int as amount, haben_bank_neutralized(id) as verrechnet from bank_transactions where bank_account_id = ${accountId} order by created_at, id`;

  it("stellt jedem Umsatz eine Gegenzeile am selben Tag gegenüber; nichts bleibt offen, der Saldo ist wie vorher", async () => {
    const { accountId, importId } = await importieren();
    expect(await nimmImportZurueck(actor, { importId, grund: "Vorzeichen vertauscht" })).toEqual({ umsaetze: 3 });
    const zeilen = await umsaetze(accountId);
    expect(zeilen).toHaveLength(6);
    expect(zeilen.every((z) => z.verrechnet)).toBe(true);
    expect(zeilen.reduce((summe, z) => summe + z.amount, 0)).toBe(0);
    const [ungleich] = await u.sql<{ n: number }[]>`
      select count(*)::int as n from bank_neutralizations n
        join bank_transactions a on a.id = n.transaction_id join bank_transactions b on b.id = n.counter_transaction_id
       where a.booking_date <> b.booking_date or a.amount + b.amount <> 0`;
    expect(ungleich!.n).toBe(0);
    const konto = (await u.bank.listAccounts()).find((k) => k.id === accountId)!;
    expect(konto).toMatchObject({ openCount: 0, lastImport: null });
    expect(await listDateiImporte(accountId)).toEqual([
      expect.objectContaining({ id: importId, sperre: null, zurueckgenommen: expect.objectContaining({ grund: "Vorzeichen vertauscht" }) }),
    ]);
    // Ein zweiter Klick ändert nichts
    await nimmImportZurueck(actor, { importId, grund: "noch einmal" });
    expect(await umsaetze(accountId)).toHaveLength(6);
  });

  it("danach kommt dieselbe Datei neu herein, ein weiteres Mal ist sie wieder doppelt", async () => {
    const { accountId, importId } = await importieren();
    await nimmImportZurueck(actor, { importId, grund: "falsche Datei" });
    const neu = await importieren();
    expect(neu).toMatchObject({ accountId, added: 3 });
    expect((await importieren()).added).toBe(0);
    const [frei] = await u.sql<{ offen: number }[]>`
      select count(*)::int as offen from bank_transactions where bank_account_id = ${accountId} and not haben_bank_neutralized(id)`;
    expect(frei!.offen).toBe(3);
    await nimmImportZurueck(actor, { importId: neu.importId, grund: "noch einmal falsch" }).catch(() => undefined);
    // Mit richtigem Vorzeichen sind es andere Umsätze
    expect((await importieren(csv("-"))).added).toBe(3);
  });

  it("gilt nach der Rücknahme wieder als erster Import und nennt die Eckdaten (#4420)", async () => {
    const { importId, accountId } = await importieren();
    await nimmImportZurueck(actor, { importId, grund: "falsche Datei" });
    expect((await u.bank.importStatement(actor, csv(), accountId)).ersterImport).toMatchObject({ anzahl: 3, von: "2026-10-01", bis: "2026-10-02" });
    expect((await u.bank.importStatement(actor, csv("-"), accountId)).ersterImport).toBeUndefined();
  });

  it("lehnt ab, solange ein Umsatz zugeordnet ist, und lässt sich nicht rückgängig machen", async () => {
    const { accountId, importId } = await importieren(csv("-"));
    const [erster] = await umsaetze(accountId);
    await u.bank.allocate(actor, { kind: "gebuehren", transactionId: erster!.id, amount: erster!.amount });
    expect((await listDateiImporte(accountId))[0]!.sperre).toMatch(/Ein Umsatz ist zugeordnet/);
    await expect(nimmImportZurueck(actor, { importId, grund: "x" })).rejects.toThrow(/Hebe zuerst die Zuordnung auf/);
    const [zuordnung] = await u.sql<{ id: string }[]>`select id from allocations`;
    await u.bank.reverseAllocation(actor, zuordnung!.id, "2026-10-05");
    await nimmImportZurueck(actor, { importId, grund: "x" });
    const [verrechnung] = await u.sql<{ id: string }[]>`select id from bank_neutralizations limit 1`;
    await expect(u.bank.reverseNeutralization(actor, verrechnung!.id)).rejects.toThrow(/zurückgenommener Import/);
    expect((await umsaetze(accountId)).every((z) => z.verrechnet)).toBe(true);
  });

  it("lässt das Original einer bestätigten Dublette stehen, sonst fehlte die Zahlung ganz", async () => {
    const { accountId, importId } = await importieren(csv("-"));
    const original = (await umsaetze(accountId)).find((z) => z.amount === -11_900);
    const zweite = await importieren(csv("-", [["01.10.26", "Lieferant Beispiel GmbH", "Rechnung 17 vom 28.09.", "-119,00"]], "zweite.csv"));
    const kopie = (await umsaetze(accountId)).find((z) => z.id !== original!.id && z.amount === original!.amount)!;
    await u.bank.markiereManuelleDublette(actor, { transactionId: kopie.id, originalId: original!.id, requestId: crypto.randomUUID() });
    const sperren = Object.fromEntries((await listDateiImporte(accountId)).map((i) => [i.id, i.sperre]));
    expect(sperren[importId]).toMatch(/das Original einer bestätigten Dublette/);
    expect(sperren[zweite.importId]).toMatch(/als Dublette bestätigt/);
    await expect(nimmImportZurueck(actor, { importId, grund: "x" })).rejects.toThrow(/Original einer bestätigten Dublette/);
  });

  it("lässt Umsätze stehen, die eine spätere Datei auch enthält; geht die zuerst zurück, geht danach auch die frühere", async () => {
    const { accountId, importId } = await importieren(csv("-"));
    const spaeter = csv("-", [["05.10.26", "Kiosk", "Zeitung", "-3,20"]], "oktober.csv");
    const zweite = await importieren(spaeter);
    expect(zweite.added).toBe(1);
    await expect(nimmImportZurueck(actor, { importId, grund: "x" })).rejects.toThrow(/3 Umsätze hat auch die spätere Datei „oktober.csv“ geliefert/);
    // Auch eine Datei ohne neue Umsätze gibt den Weg frei
    const dritte = await importieren(csv("-", [], "noch-einmal.csv"));
    expect(dritte.added).toBe(0);
    for (const id of [dritte.importId, zweite.importId, importId]) await nimmImportZurueck(actor, { importId: id, grund: "falsches Konto" });
    expect((await umsaetze(accountId)).reduce((summe, z) => summe + z.amount, 0)).toBe(0);
    expect((await importieren(spaeter)).added).toBe(4);
  });

  it("nimmt nur Dateien zurück, keinen Eintrag von Hand oder Abruf", async () => {
    await umsatzMit(u, { betrag: -500 });
    await u.sql`insert into bank_imports (bank_account_id, filename, sha256, format, added, skipped) values (${u.kontoId}, 'Abruf', ${"c".repeat(64)}, 'fints', 0, 0)`;
    const [abruf] = await u.sql<{ id: string }[]>`select id from bank_imports where format = 'fints'`;
    await expect(nimmImportZurueck(actor, { importId: abruf!.id, grund: "x" })).rejects.toThrow(/nur Importe aus einer Auszugsdatei/);
  });
});
