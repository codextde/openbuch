import { describe, expect, it } from "vitest";
import { ownAccountProblem } from "../own-accounts.ts";
import { eigenesKontoVorschlag } from "./kontenrahmen-vorschlag.ts";

describe("eigenesKontoVorschlag", () => {
  const telefon = { name: "Mobilfunk", parentCategory: "telefon" } as const;

  it("nimmt die nächste freie Nummer hinter dem Konto der Elternkategorie", () => {
    const erste = eigenesKontoVorschlag("SKR04", telefon, new Set())!;
    expect(Number(erste)).toBeGreaterThan(6805);
    expect(ownAccountProblem({ ...telefon, kontenrahmen: "SKR04", account: erste })).toBeNull();
    const zweite = eigenesKontoVorschlag("SKR04", telefon, new Set([erste]))!;
    expect(Number(zweite)).toBeGreaterThan(Number(erste));
  });

  it("findet auch für Privat- und Erlöskonten eine Nummer", () => {
    for (const kr of ["SKR03", "SKR04"] as const) {
      expect(eigenesKontoVorschlag(kr, { name: "Netz", parentCategory: "internet" }, new Set())).toMatch(/^\d{4}$/);
    }
  });
});
