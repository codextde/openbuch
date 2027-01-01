import { describe, expect, it, vi } from "vitest";
import { alsFormular } from "../../openbuch/voranmeldung-formular.ts";
import { voranmeldungenAus } from "./voranmeldung-formular.ts";

describe("bestätigte Voranmeldungen in einem Formular mit Datei", () => {
  const senden = vi.fn(async ({ data }: { data: FormData }) => voranmeldungenAus(data));
  const sende = (voranmeldungen?: string[]) => alsFormular(senden)({ data: { form: new FormData(), ...(voranmeldungen ? { voranmeldungen } : {}) } });

  it("kommen auf dem Server so an, wie der Dialog sie bestätigt hat", async () => {
    expect(await sende(["2026-09", "2026-10"])).toEqual(["2026-09", "2026-10"]);
  });

  it("schickt die Dateien mit der Bestätigung noch einmal, auch wenn der Versand sie im Formular ersetzt", async () => {
    const form = new FormData();
    for (const name of ["eins.pdf", "zwei.pdf"]) form.append("file", new File(["x"], name));
    const namen: unknown[] = [];
    const ersetzt = alsFormular(async ({ data }) => {
      namen.push(data.getAll("file").map((datei) => (datei as File).name));
      data.delete("file");
    });
    await ersetzt({ data: { form } });
    await ersetzt({ data: { form, voranmeldungen: ["2026-09"] } });
    expect(namen).toEqual([
      ["eins.pdf", "zwei.pdf"],
      ["eins.pdf", "zwei.pdf"],
    ]);
  });

  it("ohne Bestätigung fehlt das Feld", async () => {
    expect(await sende()).toBeUndefined();
  });
});
