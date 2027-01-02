import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { unzipSync } from "fflate";
import type postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportAbfrage, ExportArt } from "../../../lib/export-auswahl.ts";
import { leeren, setupTestDb, testDatabaseUrl } from "../../test-db.ts";
import { rechnungUndBeleg } from "../auswertungen/test-rechnung-und-beleg.ts";

/* Exporte für einen Zeitraum. Alle Daten sind erfunden: Rechnung vom 05.03.2026, bezahlt am 04.05.; Beleg vom 10.04., bezahlt am 08.06. */
describe.skipIf(!testDatabaseUrl)("Exporte für einen Zeitraum (Postgres)", () => {
  let sql: postgres.Sql;
  let zeitraumExport: typeof import("./zeitraum.ts").zeitraumExport;
  let ids: { belegId: string; rechnungId: string };

  const JETZT = new Date("2026-07-15T10:00:00Z");
  const JAHR = { von: "2026-01-01", bis: "2026-12-31" };
  const MAI = { von: "2026-05-01", bis: "2026-05-31" };

  beforeAll(async () => {
    sql = await setupTestDb();
    ({ zeitraumExport } = await import("./zeitraum.ts"));
    await leeren(sql)`truncate company cascade`;
    ids = await rechnungUndBeleg(sql, "einzelunternehmen", "SKR03", "ist");
  }, 180_000);

  afterAll(async () => {
    await sql?.end();
  });

  const laden = (art: ExportArt, abfrage: ExportAbfrage) => zeitraumExport(art, abfrage, JETZT);

  async function zeilen(art: ExportArt, abfrage: ExportAbfrage) {
    const datei = await laden(art, abfrage);
    if (!("csv" in datei)) throw new Error("keine CSV");
    const [kopf, ...rest] = datei.csv
      .replace(/^\uFEFF/, "")
      .trimEnd()
      .split("\r\n")
      .map((z) => z.split(";"));
    return rest.map((z) => Object.fromEntries(kopf!.map((k, i) => [k, z[i]!])));
  }

  async function zip(art: ExportArt, abfrage: ExportAbfrage) {
    const datei = await laden(art, abfrage);
    if (!("strom" in datei)) throw new Error("fehler" in datei ? datei.fehler : "kein ZIP");
    const dateien = unzipSync(new Uint8Array(await new Response(datei.strom).arrayBuffer()));
    return { filename: datei.filename, dateien, text: (pfad: string) => new TextDecoder().decode(dateien[pfad]) };
  }

  it("Bankumsätze: je Konto eine lesbare CSV und die Datei für DATEV, auf Wunsch nur nicht zugeordnete", async () => {
    const { filename, dateien, text } = await zip("bankumsaetze", JAHR);
    expect(filename).toBe("Bankumsätze-2026-Testfirma.zip");
    const namen = Object.keys(dateien).sort();
    expect(namen).toHaveLength(2);
    expect(namen[0]).toBe(`DATEV/${namen[1]}`);
    const csv = text(namen[1]!).trimEnd().split("\r\n");
    expect(csv).toHaveLength(3);
    expect(csv[1]).toContain("2026-05-04;2026-05-04;1190,00;EUR;Nordwerk;");
    expect(csv[1]).toMatch(/;0,00$/);
    expect(text(namen[0]!).split("\r\n")[0]).toMatch(/^"12030000";"DE\d{20}";"";;04\.05\.2026;04\.05\.2026;1190\.00;"Nordwerk";/);

    await sql`update bank_accounts set purpose = 'geschaeft'`;
    expect(await laden("bankumsaetze", { ...JAHR, offene: "1" })).toEqual({ fehler: "In diesem Zeitraum sind alle Bankumsätze zugeordnet." });
    expect(await laden("bankumsaetze", { von: "2026-01-01", bis: "2026-01-31" })).toHaveProperty("fehler");
  });

  it("Rechnungen und Belege nach Belegdatum oder nach dem Tag der Zahlung", async () => {
    const maerz = { von: "2026-03-01", bis: "2026-03-31" };
    expect(await zeilen("rechnungen", maerz)).toMatchObject([
      {
        Datum: "2026-03-05",
        "Netto (EUR)": "1000,00",
        "Bezahlt (EUR)": "1190,00",
        "Davon im Zeitraum (EUR)": "0,00",
        "Letzte Zahlung": "2026-05-04",
        "Offen (EUR)": "0,00",
      },
    ]);
    expect(await zeilen("rechnungen", MAI)).toEqual([]);
    expect(await zeilen("rechnungen", { ...MAI, nach: "zahlung" })).toMatchObject([{ Kunde: "Nordwerk", "Davon im Zeitraum (EUR)": "1190,00" }]);
    expect(await zeilen("rechnungen", { ...maerz, nach: "zahlung" })).toEqual([]);
    expect(await zeilen("belege", { von: "2026-06-01", bis: "2026-06-30", nach: "zahlung" })).toMatchObject([
      {
        Belegnummer: "B-1",
        Lieferant: "Hafenwerft",
        "Umsatzsteuer (EUR)": "38,00",
        Status: "Gebucht",
        "Bezahlt mit": "Bank",
        "Bezahlt (EUR)": "238,00",
        "Offen (EUR)": "0,00",
      },
    ]);

    const { dateien, text } = await zip("dateien", JAHR);
    expect(
      Object.keys(dateien)
        .map((p) => p.replace(/^(\w+)\/.*\.(\w+)$/, "$1 $2"))
        .sort(),
    ).toEqual(["Ausgang csv", "Ausgang pdf", "Eingang csv", "Eingang jpg"]);
    expect(text("Eingang/eingangsbelege.csv")).toContain("Hafenwerft");
  });

  it("Kontenblätter enden mit den Salden der Saldenliste, Kunden und Lieferanten mit denen ihrer Sammelkonten", async () => {
    const { ledgerRangeVonBis, saldenlisteMitVortrag } = await import("../buchhaltung/index.ts");
    for (const bis of ["2026-03-31", "2026-04-30", "2026-06-30"]) {
      const z = { von: "2026-03-01", bis };
      const salden = await saldenlisteMitVortrag(ledgerRangeVonBis({ beginnMonat: 1 }, z));
      const wert = (r: Record<string, string>) => (r["S/H"] === "H" ? -1 : 1) * Number(r.Saldo!.replace(",", "")) + 0;
      const blaetter = await zeilen("kontenblaetter", z);
      const enden = new Map(blaetter.map((r) => [r.Konto!, wert(r)]));
      expect([...enden]).toEqual(salden.map((s) => [s.account, s.saldo]));
      const kontakte = await zeilen("kontaktkonten", z);
      const jeKontakt = new Map(kontakte.map((r) => [`${r.Art} ${r.Name}`, wert(r)]));
      const sammel = (konto: string) => salden.find((s) => s.account === konto)?.saldo ?? 0;
      expect([bis, jeKontakt.get("Kunde Nordwerk") ?? 0]).toEqual([bis, sammel("1400")]);
      expect([bis, [...jeKontakt].filter(([k]) => k.startsWith("Lieferant")).reduce((s, [, w]) => s + w, 0)]).toEqual([bis, sammel("1600")]);
    }
    expect(await laden("kontenblaetter", { von: "2025-12-01", bis: "2026-01-31" })).toEqual({
      fehler: "Von und bis müssen im selben Wirtschaftsjahr liegen.",
    });
  });

  it("Betriebsprüfung: nur der Zeitraum, Anlagen nur im ganzen Jahr, index.xml hält die DTD ein", async () => {
    const quartal = await zip("pruefung", { von: "2026-01-01", bis: "2026-03-31", anlagen: "1" });
    expect(quartal.filename).toBe("Betriebsprüfung-2026-Q1-Testfirma.zip");
    expect(Object.keys(quartal.dateien).sort()).toEqual([
      "LIESMICH.txt",
      "belege/belege.csv",
      "belege/positionen.csv",
      "buchungen/journal.csv",
      "buchungen/salden.csv",
      "gdpdu-01-03-2019.dtd",
      "index.xml",
      "pruefsummen.sha256",
      "rechnungen/positionen.csv",
      "rechnungen/rechnungen.csv",
      "stammdaten/debitoren.csv",
      "stammdaten/kontenplan.csv",
      "stammdaten/kreditoren.csv",
    ]);
    expect(quartal.text("belege/belege.csv")).not.toContain("Hafenwerft");
    expect(quartal.text("stammdaten/debitoren.csv")).toContain("Nordwerk");
    expect(quartal.text("rechnungen/positionen.csv")).toMatch(/;1;;Wartung;;1,000;Psch\.;1000,00;19,00;1000,00;EUR;/);

    const jahr = await zip("pruefung", { ...JAHR, anlagen: "1", protokoll: "1", dateien: "1" });
    const namen = Object.keys(jahr.dateien);
    expect(namen).toContain("anlagen/anlagenverzeichnis.csv");
    expect(namen).toEqual(expect.arrayContaining(["protokoll/audit.csv", "protokoll/benutzer.csv"]));
    expect(namen.filter((n) => /^(rechnungen|belege)\/.*\.(pdf|jpg)$/.test(n))).toHaveLength(2);
    expect(jahr.text("belege/belege.csv")).toContain(ids.belegId);
    for (const [pfad, sha] of jahr
      .text("pruefsummen.sha256")
      .trimEnd()
      .split("\n")
      .map((z) => [z.slice(66), z.slice(0, 64)] as const))
      expect([pfad, Buffer.from(await crypto.subtle.digest("SHA-256", new Uint8Array(jahr.dateien[pfad]!))).toString("hex")]).toEqual([pfad, sha]);
    if (!existsSync("/usr/bin/xmllint")) return;
    const ordner = mkdtempSync(join(tmpdir(), "pruefung-"));
    try {
      for (const name of ["index.xml", "gdpdu-01-03-2019.dtd"]) writeFileSync(join(ordner, name), jahr.dateien[name]!);
      execFileSync("/usr/bin/xmllint", ["--nonet", "--noout", "--valid", join(ordner, "index.xml")], { stdio: "pipe" });
    } finally {
      rmSync(ordner, { recursive: true });
    }
  });

  it("Rechnungen: Nach einem Ersatz steht die Zahlung nur bei der letzten Rechnung", async () => {
    const { createDraft, cancelInvoice, finalizeInvoice } = await import("../rechnungen/index.ts");
    const { kleinunternehmerStand } = await import("../auswertungen/test-umsatz-stand.ts");
    const [alt] = await sql<{ contact_id: string }[]>`select contact_id from invoices where id = ${ids.rechnungId}`;
    await cancelInvoice("test-user", ids.rechnungId, "2026-07-01");
    const entwurf = await createDraft("test-user", {
      ...{ contactId: alt!.contact_id, issueDate: "2026-07-02", serviceFrom: "2026-02-01", serviceTo: "2026-02-28", paymentTermDays: 14 },
      ...{ format: "zugferd", note: "", replacesInvoiceId: ids.rechnungId },
      lines: [{ description: "Wartung", quantity: 1000, unit: "Psch.", unitPrice: 100_000, taxRate: 1900 }],
    });
    const ersatz = await finalizeInvoice("test-user", entwurf.id, kleinunternehmerStand);
    const bezahlt = async (abfrage: ExportAbfrage) =>
      (await zeilen("rechnungen", abfrage)).filter((r) => r["Bezahlt (EUR)"] !== "0,00").map((r) => [r.Nummer, r["Bezahlt (EUR)"]]);
    expect(await bezahlt(JAHR)).toEqual([[ersatz.number, "1190,00"]]);
    expect(await bezahlt({ ...MAI, nach: "zahlung" })).toEqual([[ersatz.number, "1190,00"]]);
    expect(await bezahlt({ von: "2026-03-01", bis: "2026-03-31" })).toEqual([]);
  });
});
