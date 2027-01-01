import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildKontoauszugPdf, buildSaldenbestaetigungPdf, kontoauszugPdfData, kontoDateiname, saldenbestaetigungPdfData } from "./kontokorrent.ts";
import { sampleBuyer, sampleSeller } from "./samples.ts";

const hasPoppler = spawnSync("pdftotext", ["-v"]).status === 0;
const glatt = (text: string) => text.replace(/[\s ]+/g, " ");

function pdfText(pdf: Uint8Array): string {
  const dir = mkdtempSync(join(tmpdir(), "openbuch-konto-"));
  try {
    writeFileSync(join(dir, "konto.pdf"), pdf);
    return glatt(spawnSync("pdftotext", ["-layout", join(dir, "konto.pdf"), "-"], { encoding: "utf8" }).stdout);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const blatt = { date: "2026-12-29", language: "de", seite: "kunde", seller: sampleSeller, buyer: sampleBuyer } as const;
const auszug = {
  ...blatt,
  von: "2026-01-01",
  bis: "2026-12-31",
  anfang: 11_900,
  zeilen: [
    { datum: "2026-02-01", text: "Rechnung", beleg: "2026-004", betrag: 100_000, saldo: 111_900 },
    { datum: "2026-02-14", text: "Zahlung", beleg: "2026-004", betrag: -98_000, saldo: 13_900 },
    { datum: "2026-02-14", text: "Skonto gewährt", beleg: "2026-004", betrag: -2_000, saldo: 11_900 },
  ],
  soll: 100_000,
  haben: 100_000,
  ende: 11_900,
};

describe("Kundenkonto und Saldenbestätigung als Blatt", () => {
  it("führt Soll, Haben und den laufenden Saldo zwischen Anfang und Ende", () => {
    const rows = kontoauszugPdfData(auszug).rows.map((r) => r.zellen.map(glatt));
    expect(rows[0]).toEqual(["", "Saldo zu Beginn des 01.01.2026", "", "", "119,00 €"]);
    expect(rows[1]).toEqual(["01.02.2026", "Rechnung 2026-004", "1.000,00 €", "", "1.119,00 €"]);
    expect(rows[2]).toEqual(["14.02.2026", "Zahlung 2026-004", "", "980,00 €", "139,00 €"]);
    expect(rows.at(-1)).toEqual(["", "Saldo am 31.12.2026", "", "", "119,00 €"]);
  });

  it("nennt, zu wessen Gunsten der Saldo ist, ohne Vorzeichen", () => {
    const daten = (saldo: number) => saldenbestaetigungPdfData({ ...blatt, stichtag: "2026-12-31", saldo, offen: [] });
    expect(glatt(Object.values(daten(-5_000).betrag).join(": "))).toBe("Saldo zu Ihren Gunsten: 50,00 €");
    expect(daten(5_000).betrag.label).toBe("Saldo zu unseren Gunsten");
    expect(daten(0).betrag.label).toContain("ausgeglichen");
    expect(daten(0).tabellentext).toBeNull();
  });

  it("setzt im zweiten Versuch ein Ersatzzeichen in die Nummern, nicht in den Namen des Kontakts (#4418)", () => {
    const doc = { ...blatt, buyer: { ...sampleBuyer, name: "東京 GmbH" }, ersatzzeichen: true };
    const zeilen = [{ datum: "2026-02-01", text: "Rechnung", beleg: "2026-東", betrag: 100_000, saldo: 111_900 }];
    const konto = kontoauszugPdfData({ ...auszug, ...doc, zeilen });
    expect(JSON.stringify(konto.rows)).toContain("2026-□");
    expect(konto.recipient).toContain("東京 GmbH");
    expect(JSON.stringify(kontoauszugPdfData({ ...auszug, zeilen }).rows)).toContain("2026-東");
    const offen = [{ vorgang: "r1", beleg: "2026-東", datum: "2026-09-01", betrag: 11_900, offen: 11_900 }];
    expect(JSON.stringify(saldenbestaetigungPdfData({ ...doc, stichtag: "2026-12-31", saldo: 11_900, offen }).rows)).toContain("2026-□");
  });

  it("benennt die Datei in der Sprache des Kontakts", () => {
    expect(kontoDateiname("saldenbestaetigung", { ...blatt, buyer: { ...sampleBuyer, name: "Nordwerk GmbH" } }, "2026-12-31", "pdf")).toBe(
      "Saldenbestaetigung-2026-12-31-Nordwerk-GmbH.pdf",
    );
    expect(kontoDateiname("auszug", { ...blatt, language: "en", buyer: { ...sampleBuyer, name: "Nordwerk GmbH" } }, "2026", "csv")).toBe(
      "Customer-account-2026-Nordwerk-GmbH.csv",
    );
  });

  it.runIf(hasPoppler)("setzt beide Blätter", async () => {
    expect(pdfText(await buildKontoauszugPdf(auszug))).toContain("Rechnung 2026-004 1.000,00 €");
    const text = pdfText(
      await buildSaldenbestaetigungPdf({
        ...blatt,
        stichtag: "2026-12-31",
        saldo: 11_900,
        offen: [{ beleg: "2025-091", datum: "2025-11-03", betrag: 11_900, offen: 11_900 }],
      }),
    );
    expect(text).toContain("2025-091 03.11.2025 119,00 € 119,00 €");
    expect(text).toContain("Stempel und Unterschrift");
    expect(text).toContain("keine Zahlungsaufforderung");
  });
});
