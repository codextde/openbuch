import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { beforeAll, describe, expect, it, vi } from "vitest";

/* Solange das Versandformular die Unterlagen nicht kennt, darf es die geplanten nicht durch „keine“ ersetzen */

type Geladen = { darf: boolean; unterlagen: { id: string }[]; geplant: string[] };
const server = vi.hoisted(() => ({ hole: (): Promise<unknown> => Promise.resolve() }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../../server/functions/mail-zusatz.ts", () => ({ holeMailUnterlagen: () => server.hole() }));
const { useMailZusatz } = await import("./use-mail-zusatz.ts");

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

const jetzt: { zusatz?: ReturnType<typeof useMailZusatz> } = {};
function Probe() {
  jetzt.zusatz = useMailZusatz("rechnung", "r-1");
  return null;
}

async function oeffne(antwort: Promise<Geladen>) {
  server.hole = () => antwort;
  await act(async () => createRoot(container).render(createElement(Probe)));
  return (await jetzt.zusatz!.vorbereiten()).unterlagen;
}

describe("useMailZusatz", () => {
  it("lässt die geplanten Unterlagen unverändert, bis die Liste da ist", async () => {
    expect(await oeffne(new Promise(() => {}))).toBeNull();
    expect(jetzt.zusatz!.gestoert).toBe(false);
  });

  it("lässt sie auch unverändert und sagt es, wenn die Liste sich nicht laden lässt", async () => {
    expect(await oeffne(Promise.reject(new Error("offline")))).toBeNull();
    expect(jetzt.zusatz!.gestoert).toBe(true);
  });

  it("nimmt danach die Wahl, ohne Unterlagen, die nicht mehr am Kontakt liegen", async () => {
    expect(await oeffne(Promise.resolve({ darf: true, unterlagen: [{ id: "plan" }], geplant: ["plan", "weg"] }))).toEqual(["plan"]);
    await act(async () => jetzt.zusatz!.setGewaehlt([]));
    expect((await jetzt.zusatz!.vorbereiten()).unterlagen).toEqual([]);
  });
});
