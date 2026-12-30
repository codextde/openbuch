import { expect, it, vi } from "vitest";
import { RECHT_FEHLT } from "../../openbuch/rechte/freigabe.ts";
import { belegSeitenAngaben, belegSeitentext, belegSuche } from "../modules/belege/index.ts";
import { getBelegSeiten, getBelegSeitentext, sucheImBeleg } from "./belegseiten.ts";

// Der Test führt die registrierten Handler aus und ersetzt die HTTP-Laufzeit.
vi.mock("@tanstack/react-start", () => ({
  createServerFn: () => ({
    middleware: () => ({
      validator: () => ({ handler: (handler: unknown) => handler }),
    }),
  }),
}));
vi.mock("../middleware.ts", () => ({ readMiddleware: {} }));
vi.mock("../modules/belege/index.ts", () => ({
  belegFundstellen: vi.fn(),
  belegSeitenAngaben: vi.fn(() => ({ ok: false, grund: "unlesbar" })),
  belegSeitentext: vi.fn(),
  belegSuche: vi.fn(),
}));

it.each(["inhaber", "steuerberatung"] as const)("reicht Archivquelle und Sitzungsrolle %s an die PDF-Leser und die Suche weiter", async (rolle) => {
  const id = "25970000-0000-4000-8000-000000000001";
  const aufruf = {
    data: { id, archiv: "auftrag" as const, seite: 2, text: "Summe" },
    context: { user: { id: "nutzer-2597", role: rolle } },
  };

  await getBelegSeiten(aufruf);
  await getBelegSeitentext(aufruf);
  await sucheImBeleg(aufruf);

  const archiv = { quelle: "auftrag", rolle };
  expect(belegSeitenAngaben).toHaveBeenLastCalledWith("nutzer-2597", id, archiv);
  expect(belegSeitentext).toHaveBeenLastCalledWith("nutzer-2597", id, 2, archiv);
  expect(belegSuche).toHaveBeenLastCalledWith("nutzer-2597", id, "Summe", archiv);
});

it("gibt Dateien aus dem Archiv nur mit dem Recht „Buchhaltung“ weiter, nicht schon mit „Belege“", async () => {
  const id = "25970000-0000-4000-8000-000000000003";
  const mit = (rechte: object) => ({
    data: { id, archiv: "altbeleg" as const, seite: 1, text: "Summe" },
    context: { user: { id: "u", role: "inhaber" as const, konto: "mitarbeiter" as const, rechte } },
  });
  for (const [rechte, rolle] of [
    [{ belege: "bearbeiten" }, "mitarbeiter"],
    [{ belege: "lesen" }, "mitarbeiter"],
    [{ belege: "lesen", buchhaltung: "lesen" }, "inhaber"],
  ] as const) {
    await getBelegSeiten(mit(rechte));
    await getBelegSeitentext(mit(rechte));
    await sucheImBeleg(mit(rechte));
    const archiv = { quelle: "altbeleg", rolle };
    expect(belegSeitenAngaben).toHaveBeenLastCalledWith("u", id, archiv);
    expect(belegSeitentext).toHaveBeenLastCalledWith("u", id, 1, archiv);
    expect(belegSuche).toHaveBeenLastCalledWith("u", id, "Summe", archiv);
  }
});

it("sucht ohne Archivquelle in der Belegablage", async () => {
  const id = "25970000-0000-4000-8000-000000000002";
  const aufruf = { data: { id, text: "Summe" }, context: { user: { id: "nutzer-2597", role: "inhaber" as const } } };
  await sucheImBeleg(aufruf);
  expect(belegSuche).toHaveBeenLastCalledWith("nutzer-2597", id, "Summe", undefined);
});

it("weitere Dateien eines Belegs folgen dem Recht auf den Beleg", async () => {
  const id = "25970000-0000-4000-8000-000000000005";
  for (const [rechte, rolle] of [
    [{ belege: "lesen" }, "inhaber"],
    [{ buchhaltung: "bearbeiten" }, "mitarbeiter"],
  ] as const) {
    const aufruf = {
      data: { id, archiv: "belegdatei" as const, text: "Summe" },
      context: { user: { id: "u", role: "inhaber" as const, konto: "mitarbeiter" as const, rechte } },
    };
    await sucheImBeleg(aufruf);
    expect(belegSuche).toHaveBeenLastCalledWith("u", id, "Summe", { quelle: "belegdatei", rolle });
  }
});

it("verlangt ohne Archivquelle das Recht „Belege“, mit „Buchhaltung“ allein öffnet sich nur das Archiv", async () => {
  vi.mocked(belegSuche).mockClear();
  const mit = (rechte: object, konto: "mitarbeiter" | "steuerberatung" = "mitarbeiter") => ({
    data: { id: "25970000-0000-4000-8000-000000000004", text: "Summe" },
    context: { user: { id: "u", role: konto === "mitarbeiter" ? ("inhaber" as const) : konto, konto, rechte } },
  });
  await expect((async () => sucheImBeleg(mit({ buchhaltung: "bearbeiten" })))()).rejects.toThrow(RECHT_FEHLT);
  expect(belegSuche).not.toHaveBeenCalled();
  await sucheImBeleg(mit({ belege: "lesen" }));
  await sucheImBeleg(mit({}, "steuerberatung"));
  expect(belegSuche).toHaveBeenCalledTimes(2);
});
