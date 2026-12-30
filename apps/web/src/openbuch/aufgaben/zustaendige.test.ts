import { describe, expect, it } from "vitest";
import { zustaendige } from "./zustaendige.ts";

describe("Auswahl der Zuständigen", () => {
  const auswahl = { ich: "lena", personen: [{ id: "lena", name: "Lena" }] };
  const namen = (aufgabe: { zustaendig: string | null; zustaendigName: string | null } | null) => zustaendige(auswahl, aufgabe).map(({ label }) => label);

  it("bietet auch allein die Wahl zwischen dir und niemandem", () => {
    expect(namen(null)).toEqual(["Lena (du)", "Noch offen"]);
  });

  it("nennt, wer die Aufgabe hat, auch ohne Zugang, damit sie nicht unbemerkt jemand anderem gehört", () => {
    expect(namen({ zustaendig: "jan", zustaendigName: "Jan" })).toEqual(["Jan (ohne Zugang)", "Lena (du)", "Noch offen"]);
    expect(namen({ zustaendig: "lena", zustaendigName: "Lena" })).toEqual(["Lena (du)", "Noch offen"]);
  });
});
