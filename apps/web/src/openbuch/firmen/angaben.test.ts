import { expect, it } from "vitest";
import { kennungAus } from "./angaben.ts";

it.each([
  ["Müller Holding GmbH", "mueller-holding"],
  ["Café Noël", "cafe-noel"],
  // Der Akzent als eigenes Zeichen, wie macOS ihn in Dateinamen schreibt
  ["Cafe\u0301 Olé", "cafe-ole"],
  ["Mu\u0308ller", "mueller"],
  ["Østergård & Søn", "ostergard-son"],
  ["Straße 7 UG (haftungsbeschränkt)", "strasse-7"],
  ["漢字", "firma"],
])("macht aus „%s“ das Kürzel „%s“", (name, kennung) => {
  expect(kennungAus(name)).toBe(kennung);
});
