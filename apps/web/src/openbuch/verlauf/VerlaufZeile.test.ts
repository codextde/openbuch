import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { VerlaufEintrag } from "../../server/modules/kontaktpflege/index.ts";
import { VerlaufZeile } from "./VerlaufZeile.tsx";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ to, children }: { to: string; children: unknown }) => createElement("a", { href: to }, children as string),
}));

const eintrag = (werte: Partial<VerlaufEintrag> = {}): VerlaufEintrag => ({
  key: "notiz:1",
  id: "1",
  art: "notiz",
  gruppe: "notizen",
  tag: "2026-03-01",
  zeit: new Date("2026-03-01T09:30:00Z"),
  titel: "Notiz",
  detail: "",
  text: "Rahmenvertrag bis 2027",
  person: "Lena Beispiel",
  betrag: null,
  status: null,
  pfad: null,
  dateien: [],
  von: null,
  geaendert: false,
  tags: [],
  kommentare: 0,
  kommentierbar: null,
  taggbar: "notiz",
  ...werte,
});
const html = (werte: Partial<VerlaufEintrag> = {}) =>
  renderToStaticMarkup(createElement(VerlaufZeile, { eintrag: eintrag(werte), ich: "lena", onAktion: () => undefined }));

describe("Eintrag der Zeitleiste", () => {
  it("nennt Zeit und Autor einer Notiz und dass sie geändert ist", () => {
    expect(html()).toContain("01.03.2026, 10:30");
    expect(html()).toContain("Lena Beispiel");
    expect(html()).not.toContain("geändert");
    expect(html({ geaendert: true })).toContain("geändert");
  });

  it("gibt Text als Text aus, nie als HTML", () => {
    expect(html({ text: "<b>fett</b>" })).toContain("&lt;b&gt;fett&lt;/b&gt;");
  });

  it("kürzt eine lange Notiz und zeigt den Rest auf Wunsch", () => {
    const lang = `${"Wort ".repeat(200)}Ende`;
    expect(html({ text: lang })).toContain("Mehr");
    expect(html({ text: lang })).not.toContain("Ende");
    expect(html({ text: "kurz" })).not.toContain("Mehr");
  });

  it("verlinkt einen Beleg und zeigt Datum ohne Uhrzeit, Betrag und Status", () => {
    const beleg = html({
      art: "beleg",
      gruppe: "belege",
      titel: "Beleg L1",
      text: "",
      pfad: "/belege/1",
      betrag: "119,00 €",
      status: { art: "wort", wort: "Gebucht", ton: "neutral" },
    });
    expect(beleg).toContain('href="/belege/1"');
    expect(beleg).not.toContain("10:30");
    expect(beleg).toContain("119,00 €");
    expect(beleg).toContain("Gebucht");
  });

  it("verlinkt die Anhänge einer E-Mail und nennt ohne Link, was die Person nicht öffnen darf", () => {
    const mail = html({
      art: "mail",
      gruppe: "mails",
      dateien: [
        { name: "Angebot.pdf", pfad: "/api/gesendet/1/1" },
        { name: "Unterlage am Kontakt", pfad: null },
      ],
    });
    expect(mail).toMatch(/<a [^>]*href="\/api\/gesendet\/1\/1"[^>]*>Angebot\.pdf/);
    expect(mail).toContain('<span class="muted">Unterlage am Kontakt</span>');
    expect(html()).not.toContain("Anhänge");
  });

  it("nennt die Zahl der Kommentare", () => {
    expect(html({ kommentare: 1 })).toContain("1 Kommentar<");
    expect(html({ kommentare: 3 })).toContain("3 Kommentare");
  });
});
