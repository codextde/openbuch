import { STORNOGRUENDE } from "@haben/core";
import { describe, expect, it } from "vitest";
import { texts } from "../i18n.ts";
import { korrekturBezug } from "./korrektur-bezug.ts";

const A = { number: "RE-17", issueDate: "2025-11-03" };
const B = { number: "RE-21", issueDate: "2025-12-01" };

describe("Bezug einer Korrektur", () => {
  it("nennt die eine Rechnung, mehrere oder keine", () => {
    const de = texts("de");
    expect(korrekturBezug({ corrects: A }, de)).toBe("zur Rechnung RE-17 vom 03.11.2025");
    expect(korrekturBezug({ concerns: [A] }, de)).toBe("zur Rechnung RE-17 vom 03.11.2025");
    expect(korrekturBezug({ concerns: [A, B] }, de)).toBe("zu den Rechnungen RE-17 vom 03.11.2025, RE-21 vom 01.12.2025");
    expect(korrekturBezug({}, de)).toBeNull();
    expect(korrekturBezug({ concerns: [A, B] }, texts("en"))).toMatch(/^relating to invoices RE-17 of .+, RE-21 of .+$/);
  });

  it("übersetzt übliche Gründe, eigener Text bleibt", () => {
    const en = texts("en");
    for (const grund of [...STORNOGRUENDE.rechnung, ...STORNOGRUENDE.korrektur]) expect(en.correctionReason(grund)).not.toContain(grund);
    expect(en.correctionReason("Annual bonus")).toBe("Reason: Annual bonus");
  });
});
