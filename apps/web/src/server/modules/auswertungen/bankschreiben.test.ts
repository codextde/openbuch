import { describe, expect, it } from "vitest";
import { testDatabaseUrl } from "../../test-db.ts";
import { firma, umgebung } from "./test-korrektur-ausbuchung.ts";
import { umsatzMit } from "./test-umsatz.ts";

/** Schreiben an die Bank und Zahlungsnachweis zu einem Umsatz (bank/openbuch/bankschreiben.ts). Alle Daten sind erfunden. */
describe.skipIf(!testDatabaseUrl)("Schreiben an die Bank (Postgres)", { timeout: 60_000 }, () => {
  const u = umgebung();

  it("schreibt mit den Angaben des Umsatzes, nennt die Frist und lässt bei Eingängen nur den Nachweis zu", async () => {
    await firma(u, { kontenrahmen: "SKR03", versteuerung: "ist" });
    const abgang = await umsatzMit(u, { betrag: -11_900, datum: "2026-08-31", name: "Kiosk Süd", iban: "DE89370400440532013000", zweck: "Rechnung 17" });
    const schreiben = (art: "nachweis" | "rueckruf" | "lastschrift" | "unbeauftragt" | "karte", id = abgang) => u.bank.bankschreiben({ id, art });

    const lastschrift = await schreiben("lastschrift");
    expect(lastschrift?.bis).toBe("2026-10-26");
    expect(lastschrift?.text.replaceAll("\u00a0", " ")).toContain(
      "Betrag: 119,00 €\nBuchungstag: 31.08.2026\nEmpfänger: Kiosk Süd, DE89370400440532013000\nVerwendungszweck: Rechnung 17",
    );
    expect((await schreiben("unbeauftragt"))?.bis).toBe("2027-09-30");
    expect((await schreiben("rueckruf"))?.bis).toBeNull();
    expect((await schreiben("karte"))?.text).toContain("Grund: nicht geliefert / falscher Betrag");
    expect((await schreiben("nachweis"))?.text).toContain("keine Bestätigung der Bank");

    const eingang = await umsatzMit(u, { betrag: 5_000, datum: "2026-09-01", name: "Kunde Nord" });
    expect(await schreiben("rueckruf", eingang)).toBeNull();
    expect((await schreiben("nachweis", eingang))?.text).toContain("Zahler: Kunde Nord");

    const pdf = await u.bank.bankschreibenPdf({ id: abgang, art: "karte" }, "2026-09-02");
    expect(new TextDecoder().decode(pdf!.pdf.subarray(0, 5))).toBe("%PDF-");
    expect(pdf!.filename).toMatch(/^Reklamation-einer-Kartenzahlung.*\.pdf$/);
  });
});
