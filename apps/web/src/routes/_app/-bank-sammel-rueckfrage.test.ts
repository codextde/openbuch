import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { schliesseVoranmeldungHinweis, voranmeldungStand } from "../../lib/voranmeldung-rueckfrage.ts";
import { mitSammelRueckfrage } from "./-bank-sammel-rueckfrage.ts";

const OKTOBER = { year: 2026, month: 10, umsatzsteuer: 1_900, vorsteuer: 0 };
const fehler = (id: string, voranmeldungen?: (typeof OKTOBER)[]) => ({ id, umsatz: `Umsatz ${id}`, grund: "Grund", ...(voranmeldungen && { voranmeldungen }) });
const antworte = (ja: boolean) =>
  vi.waitFor(() => {
    const stand = voranmeldungStand();
    if (stand.art !== "frage") throw new Error("Noch keine Frage");
    stand.antwort(ja);
    return stand;
  });

beforeAll(() => vi.stubGlobal("document", { activeElement: null }));
beforeEach(schliesseVoranmeldungHinweis);

describe("Sammelbuchung und abgegebene Voranmeldungen (#4413)", () => {
  const data = { transactionIds: ["a", "b", "c", "d"], note: "Büro" };

  it("bucht ohne betroffene Voranmeldung in einem Aufruf", async () => {
    const ergebnis = { erledigt: 3, fehler: [fehler("d")] };
    const aufruf = vi.fn().mockResolvedValue(ergebnis);
    expect(await mitSammelRueckfrage(aufruf)({ data })).toBe(ergebnis);
    expect(aufruf).toHaveBeenCalledTimes(1);
    expect(voranmeldungStand()).toEqual({ art: "ruhig" });
  });

  it("fragt einmal für alle und bucht danach nur, was gewartet hat", async () => {
    const aufruf = vi
      .fn()
      .mockResolvedValueOnce({ erledigt: 1, fehler: [fehler("b", [OKTOBER]), fehler("c", [OKTOBER]), fehler("d")] })
      .mockResolvedValueOnce({ erledigt: 1, fehler: [fehler("c")] });
    const gebucht = mitSammelRueckfrage(aufruf)({ data });
    expect(await antworte(true)).toMatchObject({ betroffen: [{ ...OKTOBER, umsatzsteuer: 3_800 }] });
    expect(await gebucht).toEqual({ erledigt: 2, fehler: [fehler("d"), fehler("c")] });
    expect(aufruf).toHaveBeenLastCalledWith({ data: { ...data, transactionIds: ["b", "c"], voranmeldungen: ["2026-10"] } });
    expect(voranmeldungStand()).toMatchObject({ art: "gebucht", zeitraeume: [OKTOBER] });
  });

  it("lässt beim Abbrechen stehen, was eine Voranmeldung ändert", async () => {
    const erste = { erledigt: 1, fehler: [fehler("b", [OKTOBER])] };
    const aufruf = vi.fn().mockResolvedValue(erste);
    const gebucht = mitSammelRueckfrage(aufruf)({ data });
    await antworte(false);
    expect(await gebucht).toBe(erste);
    expect(aufruf).toHaveBeenCalledTimes(1);
    expect(voranmeldungStand()).toEqual({ art: "ruhig" });
  });
});
