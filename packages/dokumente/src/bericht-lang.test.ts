import type { Bericht } from "@haben/core";
import { expect, it } from "vitest";
import { buildBerichtPdf } from "./bericht.ts";

/** So viele Buchungszeilen lässt das Journal im PDF zu (journal-datei.ts) */
const ZEILEN = 20_000;

it("setzt ein Journal mit so vielen Zeilen, wie es zulässt, in der Frist des Render-Prozesses", async () => {
  const journal: Bericht = {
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
          ...Array.from({ length: ZEILEN }, (_, i) => ({
            zellen: ["02.03.2026", "Ausgangsrechnung", `Rechnung RE-${i + 1}, Nordwerk GmbH`, "8400", "Erlöse 19 % USt", null, 11_900, "USt19"],
          })),
          { art: "summe" as const, zellen: ["Summe", "", "", "", "", 119_000, 119_000, ""] },
        ],
      },
    ],
  };
  const pdf = await buildBerichtPdf(journal, "2026-12-31");
  expect(Buffer.from(pdf.subarray(0, 5)).toString()).toBe("%PDF-");
}, 180_000);
