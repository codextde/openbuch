import { describe, expect, it, vi } from "vitest";
import { kassenfehler, mitKassenfehler, mitZweitemVersuch } from "./verbindung.ts";

const abgerissen = () => new TypeError("Failed to fetch");

describe("Keine Antwort von OpenBuch", () => {
  it("schickt dieselbe Anfrage noch einmal und nimmt deren Antwort", async () => {
    const anfrage = vi.fn().mockRejectedValueOnce(abgerissen()).mockResolvedValue("Stand");
    expect(await mitZweitemVersuch(anfrage, 0)).toBe("Stand");
    expect(anfrage).toHaveBeenCalledTimes(2);
  });

  // Was der Aufruf einer Server Function wirft, solange statt OpenBuch der Proxy davor antwortet
  it.each([
    ["Caddy: 502 ohne Inhalt", "Invariant failed"],
    ["Traefik: 502", "Bad Gateway"],
    ["Traefik: 503 ohne gesunden Container", "no available server\n"],
    ["Traefik: 504", "Gateway Timeout"],
    ["503 als Text", "503 Service Unavailable"],
    ["504 mit leerem Text", ""],
    ["nginx: 502 als Seite", "<html>\r\n<head><title>502 Bad Gateway</title></head>"],
  ])("hält die Fehlerseite des Proxys für keine Antwort: %s", async (_, text) => {
    const anfrage = vi.fn().mockRejectedValueOnce(new Error(text)).mockResolvedValue("Stand");
    expect(await mitZweitemVersuch(anfrage, 0)).toBe("Stand");
    expect(kassenfehler(new Error(text))).toMatch(/^OpenBuch antwortet nicht\. Tippe gleich noch einmal darauf/);
    await expect(mitKassenfehler(Promise.reject(new Error(text)), "Lade die Seite neu.")).rejects.toThrow("OpenBuch antwortet nicht. Lade die Seite neu.");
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
