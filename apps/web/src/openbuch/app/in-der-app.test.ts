import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { IN_APP_SCRIPT, nachrichtZu } from "./in-der-app.ts";

const SEITE = "https://buch.example.de/f/nord/rechnungen";
const zu = (href: string, download: string | null = null) => nachrichtZu({ href, download }, SEITE);

describe("Seiten in der OpenBuch-App", () => {
  it("der Scanner der App ersetzt den im Browser, in jeder Firma und mit jeder Ansicht", () => {
    for (const href of ["/belege/scannen", "/f/nord/belege/scannen", "https://buch.example.de/f/nord/belege/scannen?liste=true"])
      expect(zu(href), href).toEqual({ art: "scannen" });
  });

  it("Dateien des Servers gehen als eigener Pfad an die App, mit dem Namen des Links oder dem Ende der Adresse", () => {
    expect(zu("/f/nord/api/rechnung/7/pdf?v=2", "RE-7.pdf")).toEqual({ art: "datei", url: "/f/nord/api/rechnung/7/pdf?v=2", name: "RE-7.pdf" });
    expect(zu("/api/export/2026.zip")).toEqual({ art: "datei", url: "/api/export/2026.zip", name: "2026.zip" });
    expect(zu("/vorlage.csv", "")).toEqual({ art: "datei", url: "/vorlage.csv", name: "vorlage.csv" });
    expect(zu("/api/x/%E0%A4%A")).toMatchObject({ name: "%E0%A4%A" });
  });

  it("was erst im Browser entsteht, geht als Inhalt hinüber", () => {
    expect(zu("blob:https://buch.example.de/1-2-3", "Export.csv")).toEqual({ art: "blob", url: "blob:https://buch.example.de/1-2-3", name: "Export.csv" });
  });

  it("gewöhnliche Links, fremde Seiten und die Anmeldung bleiben, wie sie sind", () => {
    for (const href of [
      "/f/nord/belege",
      "/belege/scannen-hilfe",
      "https://haben.app/api/x",
      "https://boese.example/belege/scannen",
      "/api/auth/sign-out",
      "mailto:a@b.de",
      "http://",
    ])
      expect(zu(href), href).toBeNull();
  });

  it("weder Adresse noch Name führen woandershin", () => {
    // Beides liest sich allein als Adresse eines anderen Servers
    for (const href of ["https://buch.example.de//boese.example/x.pdf", "/.//boese.example/x.pdf", "/f/nord//boese.example/api/x"])
      expect(JSON.stringify(zu(href, "x.pdf")), href).not.toMatch(/"url":"\/\//);
    expect(zu("https://buch.example.de//boese.example/x.pdf", "x.pdf")).toBeNull();
    for (const [href, download] of [
      ["/api/x/..%2F..%2F..%2Fboese.sh", null],
      ["/api/x/1", "../../boese.sh"],
      ["/api/x/1", "..\\..\\boese.sh"],
      ["/api/x/1", "a\u0000/b.pdf"],
      ["blob:https://buch.example.de/1", "/etc/passwd"],
    ] as const)
      expect((zu(href, download) as { name: string }).name, `${href} ${download}`).toMatch(/^[^./\\\p{Cc}][^/\\\p{Cc}]*$/u);
    expect(zu("/api/x/1", "..")).toMatchObject({ name: "Datei" });
    expect(zu("/api/x/1", "RE 2026/12.pdf")).toMatchObject({ name: "RE 2026_12.pdf" });
  });

  it("das Skript im Kopf der Seite kennzeichnet nur die App", () => {
    const laeuft = (userAgent: string) => {
      const dataset: Record<string, string> = {};
      runInNewContext(IN_APP_SCRIPT, { navigator: { userAgent }, document: { documentElement: { dataset } } });
      return dataset.inApp;
    };
    expect([laeuft("Mozilla/5.0 OpenBuchApp/1.0.0 (android)"), laeuft("Mozilla/5.0 Chrome/150")]).toEqual(["1", undefined]);
  });
});
