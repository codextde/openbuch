import { describe, expect, it, vi } from "vitest";
import { alsFormular } from "../../openbuch/voranmeldung-formular.ts";
import { voranmeldungenAus } from "./voranmeldung-formular.ts";

describe("bestätigte Voranmeldungen in einem Formular mit Datei", () => {
  const senden = vi.fn(async ({ data }: { data: FormData }) => voranmeldungenAus(data));
  const sende = (voranmeldungen?: string[]) => alsFormular(senden)({ data: { form: new FormData(), ...(voranmeldungen ? { voranmeldungen } : {}) } });

  it("kommen auf dem Server so an, wie der Dialog sie bestätigt hat", async () => {
    expect(await sende(["2026-09", "2026-10"])).toEqual(["2026-09", "2026-10"]);
  });

  it("ohne Bestätigung fehlt das Feld", async () => {
    expect(await sende()).toBeUndefined();
  });
});
