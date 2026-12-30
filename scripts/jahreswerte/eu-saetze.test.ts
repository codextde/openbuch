import { describe, expect, it } from "vitest";
import { EU_ZIELLAENDER, euSteuersaetzeAm } from "../../packages/core/src/eu-steuersaetze.ts";
import { pruefeEuSaetze, TEDB_URL } from "./eu-saetze.ts";
import { antwort, nachgestellt, netzwerkfehler } from "./nachgestellt.ts";

const heute = new Date("2026-12-29T08:00:00Z");
const TAG = "2027-02-27";
const zeile = (land: string, satz: number) =>
  `<vatRateResults><memberState>${land === "GR" ? "EL" : land}</memberState><type>STANDARD</type><rate><type>DEFAULT</type><value>${satz / 100}</value></rate></vatRateResults>`;
const xml = (aendern: (land: string, saetze: number[]) => number[] = (_, saetze) => saetze) =>
  EU_ZIELLAENDER.flatMap((land) =>
    aendern(
      land,
      euSteuersaetzeAm(land, TAG).map((s) => s.satz),
    ).map((satz) => zeile(land, satz)),
  ).join("");
const pruefe = (text: string) => pruefeEuSaetze(heute, nachgestellt({ [TEDB_URL]: antwort(200, text) }));

describe("Umsatzsteuersätze anderer EU-Länder", () => {
  it("meldet nichts, solange die Tabelle stimmt, auch mit den Sätzen der Überseegebiete", async () => {
    expect(await pruefe(xml((land, saetze) => (land === "FR" ? [...saetze, 850] : saetze)))).toEqual({ befunde: [], warnungen: [] });
  });

  it("die ermäßigten Sätze von Madeira und den Azoren nennt der Dienst nicht", async () => {
    expect(await pruefe(xml((land, saetze) => (land === "PT" ? [2300, 2200, 1600, 1300, 600] : saetze)))).toEqual({ befunde: [], warnungen: [] });
  });

  it("nennt je Land, was neu ist und was entfällt", async () => {
    const { befunde } = await pruefe(xml((land, saetze) => (land === "GR" ? [2500, ...saetze.slice(1)] : saetze)));
    expect(befunde).toHaveLength(1);
    expect(befunde[0]!.schluessel).toBe("eu-saetze-2027-02");
    expect(befunde[0]!.text).toContain("- GR: neu 25 %, entfallen 24 %");
  });

  it("warnt bei fehlender Antwort und bei einer Antwort ohne Sätze", async () => {
    expect((await pruefeEuSaetze(heute, nachgestellt({ [TEDB_URL]: netzwerkfehler }))).warnungen[0]).toContain("nicht erreichbar");
    expect((await pruefe("<leer/>")).warnungen[0]).toContain("keine Sätze für AT");
  });
});
