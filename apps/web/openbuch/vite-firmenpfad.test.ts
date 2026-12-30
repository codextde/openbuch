import { describe, expect, it } from "vitest";
import { firmenpfadEinsetzen } from "./vite-firmenpfad.ts";

describe("Anfang der Firma vor Adressen unter /api", () => {
  const ohneImport = (code: string) => firmenpfadEinsetzen(code, "/x/Seite.tsx")?.split("\n").slice(1).join("\n");

  it("umhüllt Literale und Vorlagen, auch verkettete und mehrere in einer Zeile", () => {
    expect(ohneImport('const a = () => fetch("/api/logo?v=" + v);')).toBe('const a = () => fetch(__mitFirmenpfad("/api/logo?v=") + v);');
    // biome-ignore lint/suspicious/noTemplateCurlyInString: Quelltext mit einer Vorlage
    expect(ohneImport("const a = (id) => `/api/beleg/${id}`;")).toBe("const a = (id) => __mitFirmenpfad(`/api/beleg/${id}`);");
    expect(ohneImport('function f() { return ["/api/a", "/api/b"]; }')).toBe('function f() { return [__mitFirmenpfad("/api/a"), __mitFirmenpfad("/api/b")]; }');
  });

  it("lässt Anmeldung, andere Adressen und Code ohne /api, wie sie sind", () => {
    for (const code of ['const a = () => fetch("/api/auth/sign-out");', 'const a = () => "/belege";', 'const a = () => "https://x.example/api/a";'])
      expect(firmenpfadEinsetzen(code, "/x/Seite.tsx")).toBeNull();
  });

  it("bricht den Build ab, wenn eine Adresse beim Laden des Moduls feststeht: Sie gälte für die Firma des ersten Aufrufs", () => {
    expect(() => firmenpfadEinsetzen('export const LOGO = "/api/logo";', "/x/Seite.tsx")).toThrow("gehört in eine Funktion");
  });
});
