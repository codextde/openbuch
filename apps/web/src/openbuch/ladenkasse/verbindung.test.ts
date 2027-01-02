import { describe, expect, it, vi } from "vitest";
import { kassenfehler, mitZweitemVersuch } from "./verbindung.ts";

const abgerissen = () => new TypeError("Failed to fetch");

describe("Keine Antwort von OpenBuch", () => {
  it("schickt dieselbe Anfrage noch einmal und nimmt deren Antwort", async () => {
    const anfrage = vi.fn().mockRejectedValueOnce(abgerissen()).mockResolvedValue("Stand");
    expect(await mitZweitemVersuch(anfrage, 0)).toBe("Stand");
    expect(anfrage).toHaveBeenCalledTimes(2);
  });

  it("wiederholt nicht, was der Server abgelehnt hat", async () => {
    const anfrage = vi.fn().mockRejectedValue(new Error("Diesen Artikel gibt es nicht mehr."));
    await expect(mitZweitemVersuch(anfrage, 0)).rejects.toThrow("Diesen Artikel gibt es nicht mehr.");
    expect(anfrage).toHaveBeenCalledTimes(1);
  });

  it("sagt dem Kassierer auf Deutsch, was er tun kann", () => {
    expect(kassenfehler(abgerissen())).toBe("OpenBuch antwortet nicht. Tippe gleich noch einmal darauf, doppelt kassiert wird dabei nichts.");
    expect(kassenfehler(abgerissen(), "Lade die Seite neu, bevor du kassierst.")).toBe("OpenBuch antwortet nicht. Lade die Seite neu, bevor du kassierst.");
    expect(kassenfehler(new Error("Es ist nichts erfasst."))).toBe("Es ist nichts erfasst.");
  });
});
