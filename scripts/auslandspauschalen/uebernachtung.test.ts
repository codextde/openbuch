import { expect, it } from "vitest";
import { parseUebernachtungen } from "./uebernachtung.ts";

const TEXT = `Übersicht über die ab 1. Januar 2026 geltenden Pauschbeträge für
     Verpflegungsmehraufwendungen und Übernachtungskosten im Ausland
   €      €     €
Dänemark                                 75             50              183
Schweiz
–      Genf                              70             47              197
–      im Übrigen                        67             45              195
`;

it("liest die dritte Spalte je Land und Ort", () => {
  expect(parseUebernachtungen(TEXT)).toEqual({ ab: 2026, naechte: { Dänemark: 18300, "Schweiz – Genf": 19700, "Schweiz – im Übrigen": 19500 } });
});
