import { join } from "node:path";
import type { Bericht } from "@haben/core";
import { PDFDocument } from "pdf-lib";
import { expect, it } from "vitest";
import { berichtPdfData, buildBerichtPdf } from "./bericht.ts";
import { createRenderClient } from "./render-client.ts";
import { PACKAGE_DIR } from "./typst-compiler.ts";
import { templateInputs } from "./vorlage-eingaben.ts";

const MB = 1024 * 1024;

const journal = (zeilen: number): Bericht => ({
  titel: "Journal",
  firma: "Nordlicht Software GmbH",
  kopf: [["Zeitraum", "01.01.2026 bis 31.12.2026"]],
  quer: true,
  hinweise: [],
  tabellen: [
    {
      spalten: [
        { titel: "Datum", breite: "6em" },
        { titel: "Herkunft", breite: "8em" },
        { titel: "Buchungstext" },
        { titel: "Konto", breite: "4em" },
        { titel: "Bezeichnung" },
        { titel: "Soll", rechts: true, breite: "7em" },
        { titel: "Haben", rechts: true, breite: "7em" },
        { titel: "Steuer", breite: "6em" },
      ],
      zeilen: [
        ...Array.from({ length: zeilen }, (_, i) => ({
          zellen: ["02.03.2026", "Ausgangsrechnung", `Rechnung RE-${i + 1}, Nordwerk GmbH`, "8400", "Erlöse 19 % USt", null, 11_900, "USt19"],
        })),
        { art: "summe" as const, zellen: ["Summe", "", "", "", "", 119_000, 119_000, ""] },
      ],
    },
  ],
});

/** So viele Buchungszeilen lässt das Journal im PDF zu (journal-datei.ts); am Stück und ungepackt waren es 59 MB */
it("setzt ein Journal mit 20.000 Zeilen in der Frist des Render-Prozesses und in höchstens 6 MB", async () => {
  const pdf = await buildBerichtPdf(journal(20_000), "2026-12-31");
  expect(pdf.length).toBeLessThan(6 * MB);
  expect((await PDFDocument.load(pdf, { updateMetadata: false })).getPageCount()).toBeGreaterThan(500);
}, 180_000);

/** Am Stück belegte der Prozess mit 6.000 Zeilen mehr als 1 GB */
it("bleibt mit 6.000 Zeilen unter 500 MB Arbeitsspeicher", async () => {
  const client = createRenderClient({ timeoutMs: 120_000, maxMemoryBytes: 500 * MB });
  try {
    const workspace = join(PACKAGE_DIR, "templates");
    const data = templateInputs(berichtPdfData(journal(6_000), "2026-12-31"), {});
    const pdf = await client.renderPdf({ workspace, main: join(workspace, "bericht.typ"), data, files: [], inTeilen: true }, "2026-12-31");
    expect(pdf.length).toBeLessThan(2 * MB);
  } finally {
    client.close();
  }
}, 180_000);
