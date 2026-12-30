import { describe, expect, it } from "vitest";
import { entgeltfortzahlung, fortzahlungBis, type Krankheit, zeitenBis } from "./entgeltfortzahlung.ts";

/* Nach § 3 EFZG von Hand gerechnet; 42 Kalendertage ab dem ersten vollen Krankheitstag */

const krank = (id: string, von: string, bis: string | null, folgtAuf: string | null = null): Krankheit => ({ id, von, bis, folgtAuf });
const EINTRITT = "2020-01-01";

describe("Entgeltfortzahlung", () => {
  it("endet nach 42 Kalendertagen, auch wenn das Ende der Krankheit offen ist", () => {
    expect(entgeltfortzahlung([krank("a", "2026-03-02", null)], EINTRITT)).toEqual([
      { id: "a", vorher: 0, lohnBis: "2026-04-12", ohneLohn: [{ von: "2026-04-13", bis: null, grund: "sechs-wochen" }], neu: null },
    ]);
    expect(entgeltfortzahlung([krank("a", "2026-03-02", "2026-04-12")], EINTRITT)[0]!.ohneLohn).toEqual([]);
  });

  it("endet spätestens mit der Beschäftigung", () => {
    const [f] = entgeltfortzahlung([krank("a", "2026-03-02", null)], EINTRITT);
    expect(fortzahlungBis(f!, "2026-03-31")).toMatchObject({ lohnBis: "2026-03-31", ohneLohn: [] });
    expect(fortzahlungBis(f!, "2026-04-30")).toMatchObject({ lohnBis: "2026-04-12", ohneLohn: [{ von: "2026-04-13", bis: "2026-04-30" }] });
    expect(fortzahlungBis(f!, null)).toEqual(f);
    expect(zeitenBis([{ von: "2026-01-01", bis: "2026-02-28" }], "2026-04-30")).toEqual([{ von: "2026-01-01", bis: "2026-02-28" }]);
  });

  it("zählt dieselbe Krankheit innerhalb der Fristen zusammen, eine andere neu", () => {
    const [, zweite] = entgeltfortzahlung([krank("a", "2026-01-05", "2026-02-03"), krank("b", "2026-05-04", "2026-05-31", "a")], EINTRITT);
    // 30 Tage sind verbraucht, 12 bleiben
    expect(zweite).toMatchObject({ vorher: 30, lohnBis: "2026-05-15", ohneLohn: [{ von: "2026-05-16", bis: "2026-05-31" }] });
    const [, andere] = entgeltfortzahlung([krank("a", "2026-01-05", "2026-02-03"), krank("b", "2026-05-04", "2026-05-31")], EINTRITT);
    expect(andere).toMatchObject({ vorher: 0, ohneLohn: [] });
  });

  it("beginnt nach sechs Monaten ohne die Krankheit oder zwölf Monaten seit ihrem Beginn neu", () => {
    const erste = krank("a", "2025-01-06", "2025-02-16");
    const sechs = entgeltfortzahlung([erste, krank("b", "2025-08-17", "2025-08-31", "a")], EINTRITT)[1]!;
    expect(sechs).toMatchObject({ neu: "sechs-monate", vorher: 0, ohneLohn: [] });
    const knapp = entgeltfortzahlung([erste, krank("b", "2025-08-16", "2025-08-31", "a")], EINTRITT)[1]!;
    expect(knapp).toMatchObject({ neu: null, lohnBis: null, ohneLohn: [{ von: "2025-08-16", bis: "2025-08-31" }] });
    // Dazwischen im August krank: keine sechs Monate frei, aber zwölf seit dem 6. Januar 2025
    const zwoelf = entgeltfortzahlung([erste, krank("b", "2025-08-01", "2025-08-05", "a"), krank("c", "2026-01-06", "2026-01-20", "b")], EINTRITT)[2]!;
    expect(zwoelf).toMatchObject({ neu: "zwoelf-monate", ohneLohn: [] });
  });

  it("gibt für eine zweite Krankheit während der ersten keine neuen sechs Wochen", () => {
    const [erste, zweite] = entgeltfortzahlung([krank("a", "2026-03-02", "2026-04-10"), krank("b", "2026-04-08", "2026-04-30")], EINTRITT);
    expect(erste!.ohneLohn).toEqual([]);
    // 40 Tage bis 10. April, dann noch zwei
    expect(zweite).toMatchObject({ vorher: 40, lohnBis: "2026-04-12", ohneLohn: [{ von: "2026-04-13", bis: "2026-04-30", grund: "sechs-wochen" }] });
  });

  it("zählt zwei Krankheiten hintereinander nur in dieser Zeit am Stück zusammen, danach jede für sich", () => {
    const [a, b] = [krank("a", "2026-01-02", "2026-01-31"), krank("b", "2026-02-01", "2026-02-28")];
    const [erste, zweite, wieder] = entgeltfortzahlung([a, b, krank("c", "2026-08-10", null, "a")], EINTRITT);
    expect(erste).toMatchObject({ vorher: 0, ohneLohn: [] });
    expect(zweite).toMatchObject({ vorher: 30, lohnBis: "2026-02-12", ohneLohn: [{ von: "2026-02-13", bis: "2026-02-28" }] });
    // Seit dem 31. Januar sechs Monate ohne die erste Krankheit
    expect(wieder).toMatchObject({ neu: "sechs-monate", vorher: 0, lohnBis: "2026-09-20" });
    // Von der zweiten hat die Firma nur 12 Tage bezahlt
    expect(entgeltfortzahlung([a, b, krank("d", "2026-04-13", null, "b")], EINTRITT)[2]).toMatchObject({ neu: null, vorher: 12, lohnBis: "2026-05-12" });
    // Von der ersten 30 Tage, auch wenn sie ohne die zweite dazwischen zurückkommt
    expect(entgeltfortzahlung([a, b, krank("e", "2026-04-13", null, "a")], EINTRITT)[2]).toMatchObject({ neu: null, vorher: 30, lohnBis: "2026-04-24" });
  });

  it("zahlt in den ersten vier Wochen der Beschäftigung nicht und verbraucht dort nichts", () => {
    const [nur] = entgeltfortzahlung([krank("a", "2026-03-10", "2026-03-20")], "2026-03-01");
    expect(nur).toMatchObject({ lohnBis: null, ohneLohn: [{ von: "2026-03-10", bis: "2026-03-20", grund: "wartezeit" }] });
    const [lang] = entgeltfortzahlung([krank("a", "2026-03-10", null)], "2026-03-01");
    expect(lang!.ohneLohn).toEqual([
      { von: "2026-03-10", bis: "2026-03-28", grund: "wartezeit" },
      { von: "2026-05-10", bis: null, grund: "sechs-wochen" },
    ]);
    expect(lang!.lohnBis).toBe("2026-05-09");
  });
});
