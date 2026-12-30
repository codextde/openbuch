import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { ankertag, OHNE_AUSWAHL, serienfehler, serienstand, serienwerte } from "./angaben.ts";
import { alsSerie } from "./menuepunkt.ts";

vi.mock("../../server/functions/recurring.ts", () => ({ renderSerienmail: vi.fn() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));

const { SerienMail } = await import("./SerienMail.tsx");

const text = { art: "text", subject: "Betreff", body: "" } as const;

describe("Angaben der wiederkehrenden Rechnung im Formular", () => {
  it("behält den Ankertag nur, solange der gespeicherte Termin steht", () => {
    const stand = serienstand({ anchorDay: 31, nextDate: "2027-02-28", recurrence: "P1M" });
    expect(ankertag({ ...stand, nextDate: "2027-02-28" })).toBe(31);
    expect(ankertag({ ...stand, nextDate: "2027-03-05" })).toBeUndefined();
    expect(serienstand({ anchorDay: 31, nextDate: "2027-02-28", recurrence: "P2W" }).anker).toBeNull();
  });

  it("prüft den eigenen Text nur, wenn am Termin eine E-Mail hinausgeht, und speichert sonst keinen halben", () => {
    const stand = { mail: text, anker: null, nextDate: "2027-02-28" };
    expect(serienfehler({ ...stand, mode: "festschreiben", sendByMail: true }).mailBody).toBe("Text der E-Mail fehlt.");
    expect(serienfehler({ ...stand, mode: "entwurf", sendByMail: true }).mailBody).toBeNull();
    expect(serienwerte(stand, false).mail).toBeNull();
    expect(serienwerte({ ...stand, mail: { ...text, body: "Text" } }, false).mail).toEqual({ ...text, body: "Text" });
  });
});

describe("Auswahl der E-Mail", () => {
  const html = (mail: Parameters<typeof SerienMail>[0]["v"]["mail"]) =>
    renderToStaticMarkup(
      createElement(SerienMail, {
        ...{ v: { mail } as Parameters<typeof SerienMail>[0]["v"], set: vi.fn(), error: () => undefined, language: "de", werte: null, parsed: [] },
        auswahl: { ...OHNE_AUSWAHL, benannte: [{ id: "en", name: "Maintenance", language: "en" }] },
      }),
    );

  it("zeigt Betreff und Text nur beim eigenen Text", () => {
    expect(html(null)).not.toContain('name="mailBody"');
    expect(html(text)).toContain('name="mailBody"');
  });

  it("nennt eine Vorlage, die es in der Sprache des Kunden nicht gibt", () => {
    expect(html({ art: "vorlage", id: "en" })).toContain("gibt es in der Sprache des Kunden nicht");
  });
});

describe("Als wiederkehrende Rechnung", () => {
  const rechnung = { id: "r1", kind: "rechnung", variant: null };

  it("steht nur an einer Rechnung, am ungespeicherten Entwurf gesperrt", () => {
    expect(alsSerie(rechnung)).toMatchObject([{ href: "/rechnungen/wiederkehrend/neu?rechnung=r1" }]);
    expect(alsSerie(rechnung, true)).toMatchObject([{ disabled: true, hinweis: "Speichere den Entwurf zuerst." }]);
    expect(alsSerie({ ...rechnung, kind: "storno" })).toEqual([]);
    expect(alsSerie({ ...rechnung, variant: "abschlag" })).toEqual([]);
    expect(alsSerie({ ...rechnung, documentType: "gutschrift" })).toEqual([]);
  });
});
