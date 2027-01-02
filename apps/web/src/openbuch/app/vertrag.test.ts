import { describe, expect, it } from "vitest";
import { wasFehlt, wasGeht } from "./rechte-texte.ts";
import { APP_RECHTE, appErhaeltlich, geraetAus, inAppOeffnen, inOpenBuchApp, STORE_LINKS } from "./vertrag.ts";

describe("OpenBuch-App: was Server und App gemeinsam festlegen", () => {
  it("erkennt die Web-Ansicht an der Kennung, nicht an einem Namen, der nur so endet", () => {
    for (const ja of ["Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 OpenBuchApp/1.0.0 (ios)", "OpenBuchApp/2"]) expect(inOpenBuchApp(ja), ja).toBe(true);
    for (const nein of ["Mozilla/5.0 (iPhone) Safari/604.1", "NichtOpenBuchApp/1.0", "OpenBuchApp", "", null, undefined])
      expect(inOpenBuchApp(nein), String(nein)).toBe(false);
  });

  it("kürzt den Namen des Geräts und nimmt ihm Steuerzeichen und Umbrüche", () => {
    expect(geraetAus("  iPhone von\n Ina \u202e ")).toBe("iPhone von Ina");
    expect(geraetAus("x".repeat(200))).toHaveLength(60);
    for (const leer of ["", "  \n", undefined, 7]) expect(geraetAus(leer)).toBe("Handy");
  });

  it("nennt nur die Stores, in denen es die App gibt", () => {
    expect(new URL(STORE_LINKS.android).searchParams.get("id")).toBe("de.codext.openbuch");
    expect(STORE_LINKS.ios).toBe("");
    expect([appErhaeltlich(), appErhaeltlich({ ios: "", android: "" })]).toEqual([true, false]);
  });

  it("die Adresse für die App kommt dort unverändert an", () => {
    const url = new URL(inAppOeffnen("https://buch.example.de/f/nord"));
    expect([url.protocol, url.searchParams.get("adresse")]).toEqual(["de.codext.openbuch:", "https://buch.example.de/f/nord"]);
  });

  it("sagt, was mit dem Zugang geht und was nicht", () => {
    expect(wasGeht(APP_RECHTE)).toHaveLength(4);
    expect(wasFehlt(APP_RECHTE)).toBeNull();
    expect(wasFehlt(["app:sitzung"])).toBe("Mit deinem Zugang nicht dabei: Belege hochladen, Zahlen auf der Startseite und im Widget, Mitteilungen.");
  });
});
