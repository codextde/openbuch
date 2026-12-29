import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { FUNKTIONEN } from "../../rechte/zuordnung.ts";

const firma = { bank: "DKB", iban: "DE02120300000000202051", bic: "BYLADEM1001", kontoinhaber: "", glaeubigerId: "", zahlungslink: "" };
vi.mock("./company.ts", () => ({ loadCompany: async () => firma }));
// Eine weitere Bankverbindung der Firma, vom Inhaber eingetragen
vi.mock("../../db/index.ts", () => ({
  schema: {},
  db: { select: () => ({ from: async () => [{ iban: "AT611904300234573201" }] }) },
}));
const { keineFremdeIban, zahlungsdatenNurVomInhaber } = await import("./zahlungsdaten.ts");

const mitarbeiter = { konto: "mitarbeiter", rechte: { einstellungen: "bearbeiten" } } as const;

describe("Zahlungsdaten der Firma", () => {
  it("speichern die übrigen Firmendaten auch Mitarbeiter mit dem Recht „Einstellungen“", async () => {
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, iban: "DE02 1203 0000 0000 2020 51" })).resolves.toBeUndefined();
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, zahlungslink: undefined })).resolves.toBeUndefined();
  });

  it.each([
    { iban: "DE89370400440532013000" },
    { iban: "" },
    { kontoinhaber: "Jemand Anderes" },
    { glaeubigerId: "DE98ZZZ09999999999" },
    { zahlungslink: "https://paypal.me/jemand" },
  ])("ändert nur ein Inhaber: %o", async (neu) => {
    await expect(zahlungsdatenNurVomInhaber(mitarbeiter, { ...firma, ...neu })).rejects.toThrow("ändert nur ein Inhaber");
    await expect(zahlungsdatenNurVomInhaber({ konto: "inhaber" }, { ...firma, ...neu })).resolves.toBeUndefined();
  });
});

describe("IBAN in Texten und Gestaltung", () => {
  const text = (de: string) => ({ slug: "zahlungssatz", sprache: "de", text: de });

  it.each([
    "Bitte überweise auf DE89 3704 0044 0532 0130 00.",
    "Neue Bank: DE89370400440532013000",
    "de89-3704-0044-0532-0130-00 ab sofort",
    "Konto DE89\n3704 0044\u00a00532\u200b0130 00",
    "IBAN: NL91 ABNA 0417 1643 00",
  ])("trägt ohne Inhaber zu sein niemand ein: %s", async (satz) => {
    await expect(keineFremdeIban(mitarbeiter, text(satz))).rejects.toThrow("trägt nur ein Inhaber ein");
    await expect(keineFremdeIban({ konto: "inhaber" }, text(satz))).resolves.toBeUndefined();
  });

  it.each([
    "Zahlbar bis {faellig} auf DE02 1203 0000 0000 2020 51 oder AT61 1904 3002 3457 3201.",
    "Gültig bis Ende 2026, danach gilt Angebot 2026-0012345678901234567.",
    "Zahlbar innerhalb von 14 Tagen ohne Abzug.",
  ])("erlaubt eigene Konten und andere Texte: %s", async (satz) => {
    await expect(keineFremdeIban(mitarbeiter, text(satz))).resolves.toBeUndefined();
  });

  it.each([
    ["company", "saveCompany"],
    ["company", "saveBelegtext"],
    ["logo", "saveLetterheadDesign"],
    ["markenprofile", "createMarkenprofil"],
    ["markenprofile", "updateMarkenprofil"],
    ["openbuch-zahlungsbedingungen", "saveZahlungsbedingung"],
    ["text-blocks", "saveTextBlock"],
  ])("prüft jede Funktion, deren Text auf neuen Rechnungen steht: %s:%s", (datei, name) => {
    const code = readFileSync(new URL(`../../functions/${datei}.ts`, import.meta.url), "utf8");
    expect(code.match(new RegExp(`export const ${name} = [\\s\\S]*?\\n {2}\\}\\);`))?.[0]).toContain("await keineFremdeIban(context.user, ");
  });

  it("Dateien, in denen niemand eine IBAN prüft, lädt nur ein Inhaber hoch", () => {
    for (const id of ["layouts:uploadLayout", "layouts:replaceLayout", "logo:uploadBackground"]) expect(FUNKTIONEN[id], id).toBe("inhaber");
  });
});
