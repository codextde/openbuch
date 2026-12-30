import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";

/* Ohne die Liste vom Server geht die E-Mail trotzdem hinaus und das Formular sagt, womit */

const server = vi.hoisted(() => ({ laden: (): Promise<unknown> => Promise.resolve() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../server/functions/openbuch-mail.ts", () => ({ getVersandDateien: () => server.laden(), uploadMailDateien: vi.fn() }));
const { useVersandDateien } = await import("./VersandDateien.tsx");

const lauscher = { addEventListener: () => {}, removeEventListener: () => {} };
const container = {
  nodeType: 1,
  nodeName: "DIV",
  tagName: "DIV",
  namespaceURI: "http://www.w3.org/1999/xhtml",
  ownerDocument: lauscher,
  ...lauscher,
} as unknown as HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const document = { activeElement: null, body: {}, ...lauscher };
  vi.stubGlobal("document", document);
  vi.stubGlobal("window", { event: undefined, document, ...lauscher });
});

const jetzt: { stand?: ReturnType<typeof useVersandDateien> } = {};
function Probe() {
  jetzt.stand = useVersandDateien("rechnung", "r-1");
  return null;
}

async function oeffne(antwort: Promise<unknown>) {
  server.laden = () => antwort;
  await act(async () => createRoot(container).render(createElement(Probe)));
  return jetzt.stand!;
}

describe("useVersandDateien", () => {
  it("trifft keine Wahl, solange die Liste fehlt, damit die geplanten Dateien bleiben", async () => {
    const stand = await oeffne(new Promise(() => {}));
    expect(stand.wahl()).toEqual({});
    expect(stand.fehler).toBeNull();
  });

  it("sagt, dass Senden trotzdem geht, wenn die Liste sich nicht laden lässt", async () => {
    const stand = await oeffne(Promise.reject(new Error("offline")));
    expect(stand.wahl()).toEqual({});
    expect(stand.fehler).toMatch(/ließ sich nicht laden\. Senden geht trotzdem/);
  });

  it("nennt danach die gewählten Dateien", async () => {
    const vorlagen = [{ id: "agb", templateId: null, filename: "AGB.pdf", size: 1 }];
    const stand = await oeffne(Promise.resolve({ vorlagen, unterlagen: [], anPdfMoeglich: false, geplant: null }));
    expect(stand.wahl()).toEqual({ dateien: [{ art: "datei", id: "agb" }], anPdf: false });
  });
});
