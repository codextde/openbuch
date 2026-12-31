import { expect, it } from "vitest";
import type { Rechte } from "../../openbuch/rechte/bereiche.ts";
import { ansichtIn, fuerFunktion, siehtBereich } from "./konto.ts";

const funktion = { filename: "src/server/functions/belegseiten.ts", name: "getBelegSeiten" };
/** Das Konto, wie es der Handler von getBelegSeiten bekommt */
const imHandler = (role: "mitarbeiter" | "steuerberatung", rechte: Rechte) => fuerFunktion({ role, konto: role, rechte }, "lesen", funktion, "GET")!;

it("einen zweiten Bereich sieht nur, wer das Recht darauf hat, gleich in welcher Ansicht der erste läuft", () => {
  for (const belege of ["lesen", "bearbeiten"] as const) {
    const nurBelege = imHandler("mitarbeiter", { belege });
    expect(ansichtIn(nurBelege, "buchhaltung", "lesen")).toBe("mitarbeiter");
    expect(siehtBereich(nurBelege, "buchhaltung")).toBe(false);
    const mitBuchhaltung = imHandler("mitarbeiter", { belege, buchhaltung: "lesen" });
    expect(ansichtIn(mitBuchhaltung, "buchhaltung", "lesen")).toBe("inhaber");
    expect(ansichtIn(mitBuchhaltung, "buchhaltung")).toBe("steuerberatung");
    expect(siehtBereich(mitBuchhaltung, "buchhaltung")).toBe(true);
  }
});

it("der Lesezugang der Steuerberatung gilt in jedem Bereich, auch wo sie im ersten bearbeitet", () => {
  for (const rechte of [{}, { belege: "bearbeiten" }] as const) {
    const kanzlei = imHandler("steuerberatung", rechte);
    expect(ansichtIn(kanzlei, "buchhaltung", "lesen")).toBe("steuerberatung");
    expect(siehtBereich(kanzlei, "verkauf")).toBe(true);
  }
});

it("„Als versendet markieren“ verlangt wie das Senden der Rechnung das Recht, Rechnungen abzuschließen", () => {
  for (const name of ["markDispatchedFn", "unmarkDispatchedFn"]) {
    const aufruf = (rechte: Rechte) =>
      fuerFunktion({ role: "mitarbeiter", rechte }, "inhaber", { filename: "src/server/functions/invoice-mail.ts", name }, "POST");
    expect(aufruf({ verkauf: "bearbeiten" }), name).toBeNull();
    expect(aufruf({ verkauf: "bearbeiten", festschreiben: "bearbeiten" }), name).not.toBeNull();
  }
});
