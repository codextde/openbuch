import { WIRTSCHAFTSJAHR_KALENDERJAHR } from "@haben/core";
import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { BwaAnsichtSpalte } from "../server/modules/auswertungen/index.ts";
import { BwaAnsichtTabelle } from "./BwaAnsichten.tsx";

vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: ReactNode }) => createElement("a", null, children),
}));

it("kennzeichnet ganze Euro der Jahresübersicht als Beträge, Anteile nicht", () => {
  const spalten: BwaAnsichtSpalte[] = [
    ...Array.from({ length: 12 }, (_, i) => ({ titel: `Monat ${i + 1}`, art: "betrag" as const, zeitraum: null })),
    { titel: "Anteil", art: "prozent", zeitraum: null },
    { titel: "Summe", art: "betrag", zeitraum: null },
  ];
  const zeile = { key: "erloese", label: "Erlöse", art: "zeile" as const, werte: [1_234_500, ...Array<number>(11).fill(250_000), 5_000, 3_984_500] };
  const html = renderToStaticMarkup(
    createElement(BwaAnsichtTabelle, { titel: "Jahresübersicht", spalten, zeilen: [zeile], einstellung: WIRTSCHAFTSJAHR_KALENDERJAHR }),
  );
  const zellen = [...html.matchAll(/<td([^>]*)>([^<]*)</g)].map(([, merkmale, text]) => [text!.replace("\u00a0", " "), merkmale!.includes("data-betrag")]);
  expect(zellen).toHaveLength(14);
  expect(zellen.slice(0, 2)).toEqual([
    ["12.345", true],
    ["2.500", true],
  ]);
  expect(zellen.filter(([, markiert]) => !markiert)).toHaveLength(1);
});
