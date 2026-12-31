import { describe, expect, it } from "vitest";
import { merkspeicher } from "./speicher.ts";

function speicher(werte = new Map<string, string>()) {
  return {
    getItem: (name: string) => werte.get(name) ?? null,
    setItem: (name: string, wert: string) => void werte.set(name, wert),
    removeItem: (name: string) => void werte.delete(name),
  } as unknown as Storage;
}
const gesperrt = (): Storage => {
  throw new DOMException("Access is denied for this document.", "SecurityError");
};

describe("Speicher des Browsers", () => {
  it("merkt sich mit gesperrten Websitedaten alles bis zum Neuladen", () => {
    const { lies, merke, vergiss, namen } = merkspeicher(gesperrt);
    expect(lies("a")).toBeNull();
    merke("a", "1");
    expect([lies("a"), namen()]).toEqual(["1", ["a"]]);
    vergiss("a");
    expect([lies("a"), namen()]).toEqual([null, []]);
  });

  it("gibt bei vollem Speicher den neuen Wert zurück, nicht den alten", () => {
    let voll = true;
    const werte = new Map([["a", "alt"]]);
    const echt = speicher(werte);
    const { lies, merke } = merkspeicher(() => ({
      ...echt,
      setItem: (name: string, wert: string) => {
        if (voll) throw new DOMException("quota", "QuotaExceededError");
        echt.setItem(name, wert);
      },
    }));
    merke("a", "neu");
    expect([lies("a"), werte.get("a")]).toEqual(["neu", "alt"]);
    voll = false;
    merke("a", "danach");
    werte.set("a", "anderer Tab");
    expect(lies("a")).toBe("anderer Tab");
  });
});
