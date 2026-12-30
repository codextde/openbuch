import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { privatesKontoName } from "../server/db/openbuch/konten-ohne-geld.ts";

/** Fragen nach Stammkapital gelten wirklich nur für GmbH und UG */
const ERLAUBT = ["routes/_app/einrichtung.tsx", "server/modules/buchhaltung/gruendung.ts"];

it("zählt GmbH und UG nirgends von Hand auf, sonst fehlt die Genossenschaft (isKapitalgesellschaft, isGmbhOderUg)", () => {
  const src = new URL("../", import.meta.url).pathname;
  const treffer = readdirSync(src, { recursive: true, encoding: "utf8" })
    .filter((datei) => /\.tsx?$/.test(datei) && !datei.includes(".test."))
    .filter((datei) => /"gmbh"\s*(\|\||&&)[^;]{0,40}[!=]==\s*"ug"/.test(readFileSync(`${src}${datei}`, "utf8")));
  expect(treffer.sort()).toEqual(ERLAUBT);
});

it("nennt das Konto für Zahlungen ohne Bank nach dem, dem das Geld gehört", () => {
  expect(privatesKontoName("eg")).toBe("Mitglied (ohne Bankabruf)");
  expect(privatesKontoName("ug")).toBe("Gesellschafter (ohne Bankabruf)");
  expect([privatesKontoName("ek"), privatesKontoName("kg")]).toEqual(["Privat (ohne Bankabruf)", "Privat (ohne Bankabruf)"]);
});
