import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { inFirma, setzeFirmen } from "../server/firmen/kontext.ts";
import { NewTabLink } from "./NewTabLink.tsx";

/** Der Link als HTML; den Text gibt createElement als Kind mit, nicht als Eigenschaft */
function html(props: Omit<ComponentProps<typeof NewTabLink>, "children">, text: string): string {
  return renderToStaticMarkup(createElement(NewTabLink, props as ComponentProps<typeof NewTabLink>, text));
}

afterEach(() => setzeFirmen(null));

describe("NewTabLink: Link in einen neuen Tab (DESIGN.md, Barrierefreiheit)", () => {
  it("öffnet in neuem Tab ohne Zugriff auf Haben und nennt das dem Screenreader", () => {
    expect(html({ href: "https://haben.app/", className: "btn" }, "Anleitung")).toBe(
      '<a href="https://haben.app/" class="btn" target="_blank" rel="noopener noreferrer">Anleitung<span class="visually-hidden"> (öffnet in neuem Tab)</span></a>',
    );
  });

  it("hängt den Zusatz an einen eigenen Namen, der den Inhalt verdeckt", () => {
    expect(html({ href: "/api/x", "aria-label": "PDF der Abfrage vom 01.12.2026" }, "PDF")).toContain(
      'aria-label="PDF der Abfrage vom 01.12.2026 (öffnet in neuem Tab)"',
    );
  });

  it("nennt mit mehreren Firmen die eigene, denn der neue Tab erfährt sie sonst nicht", () => {
    const ziele = ["/belege/7", "/f/andere/belege", "/firmen", "https://haben.app/", "//fremd.example/"];
    const firma = { nr: 2, kennung: "werkstatt", name: "Werkstatt", farbe: null };
    setzeFirmen([{ ...firma, nr: 1, kennung: "andere" }, firma]);
    const adressen = inFirma(firma, () => ziele.map((href) => /href="([^"]*)"/.exec(html({ href }, "Auf"))?.[1]), "/f/werkstatt");
    expect(adressen).toEqual(["/f/werkstatt/belege/7", ...ziele.slice(1)]);
  });
});
