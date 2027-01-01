import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectStatementFormat, parseStatement } from "../index.ts";
import { bankFehlerdatei, parseMappedStatement, readBankCsv, suggestBankMapping } from "./index.ts";

const lies = (csv: string | Uint8Array) => {
  const file = readBankCsv(typeof csv === "string" ? new TextEncoder().encode(csv) : csv);
  if ("error" in file) throw new Error(file.error);
  return file;
};
const vorlage = (name: string) => new Uint8Array(readFileSync(new URL(`../../../../apps/web/public/vorlagen/${name}.csv`, import.meta.url)));

describe("bankFehlerdatei", () => {
  const csv = 'Meine Bank;;\r\nBuchungstag;Name;Betrag\r\n02.01.2026;Kunde;10,00\r\n31.02.2026;"Müller; Söhne";5,00\r\n03.01.2026;Kunde;zehn;zu viel\r\n';

  it("nennt je Zeile den Grund und lässt sich nach dem Berichtigen mit derselben Zuordnung importieren", () => {
    const file = lies(csv);
    const mapping = suggestBankMapping(file.records, 1);
    const text = bankFehlerdatei(file.records, 1, parseMappedStatement(file.records, 1, mapping).rows, file.delimiter);
    const zeilen = text.trimEnd().split("\r\n");
    expect(zeilen).toHaveLength(3);
    expect(zeilen[0]).toBe("\ufeffBuchungstag;Name;Betrag;Fehler (OpenBuch)");
    expect(zeilen[1]).toMatch(/^31\.02\.2026;"Müller; Söhne";5,00;.*31\.02\.2026/);
    expect(zeilen[2]).toMatch(/;zu viel$/);

    const berichtigt = lies(text.replace("31.02.2026;", "28.02.2026;").replace("zehn", "10,00").replace(";zu viel", ""));
    const { rows } = parseMappedStatement(berichtigt.records, 0, mapping);
    expect(rows.map((r) => [r.errors, r.transaction?.amount])).toEqual([
      [[], 500],
      [[], 1000],
    ]);
  });
});

describe("Abgebrochene Datei mit Fehlerspalte (#4420)", () => {
  const kopf = "Buchungstag;Name;Betrag;Fehler (OpenBuch)";
  const gelesen = (csv: string) => {
    const { records } = lies(csv);
    return parseMappedStatement(records, 0, suggestBankMapping(records, 0)).rows.map((r) => r.transaction?.amount ?? r.errors[0]);
  };

  it("nimmt eine Zeile, die erst im Grund aufhört, und lehnt eine ab, die im Betrag aufhört", () => {
    expect(gelesen(`${kopf}\n01.10.2026;Kunde;10,00;Tag fehlt\n02.10.2026;Kunde;15,00;Betr`)).toEqual([1_000, 1_500]);
    expect(gelesen(`${kopf}\n01.10.2026;Kunde;10,00;Tag fehlt\n02.10.2026;Kunde;15,0`)).toEqual([1_000, expect.stringMatching(/bricht hier ab/)]);
  });
});

describe("Vorlagen zum Herunterladen", () => {
  it.each([
    ["bank", [119_000, -3_995]],
    ["kreditkarte", [-5_990, 5_990]],
  ])("%s: Die Spalten ordnet OpenBuch ohne Zutun zu", (name, betraege) => {
    const { records } = lies(vorlage(name));
    const mapping = suggestBankMapping(records, 0);
    const { problem, rows } = parseMappedStatement(records, 0, mapping);
    expect(problem).toBeNull();
    expect(rows.flatMap((r) => r.errors)).toEqual([]);
    expect(rows.map((r) => r.transaction?.amount)).toEqual(betraege);
    expect(rows.every((r) => r.transaction?.purpose && r.transaction.counterpartyName)).toBe(true);
  });

  it("paypal: liest sich wie der Export von PayPal, mit Gebühr", () => {
    expect(detectStatementFormat(vorlage("paypal"))).toBe("paypal-csv");
    expect(parseStatement(vorlage("paypal")).transactions.map((t) => t.amount)).toEqual([5_000, -160, -4_840]);
  });
});
