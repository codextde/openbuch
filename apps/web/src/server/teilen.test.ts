import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const sessionUser = vi.hoisted(() => vi.fn());
// let: je Test ein eigenes Verzeichnis
let dir = "";
vi.mock("./rollen.ts", () => ({ sessionUser, darf: (role: string) => role === "inhaber" }));
vi.mock("./env.ts", () => ({ env: () => ({ BETTER_AUTH_URL: "https://buch.example.de", DOCUMENTS_DIR: dir }) }));

const { Route } = await import("../routes/api/teilen.ts");
const { fertigerUpload } = await import("./teil-upload.ts");

function teilen(dateien: File[], headers: Record<string, string> = { "sec-fetch-site": "none" }) {
  const body = new FormData();
  for (const datei of dateien) body.append("files", datei);
  const request = new Request("http://app:3000/api/teilen", { method: "POST", headers, body });
  return (Route.options.server as unknown as { handlers: { POST: (context: { request: Request }) => Promise<Response> } }).handlers.POST({ request });
}

describe("Teilen an die installierte App", () => {
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "geteilt-"));
    sessionUser.mockReset().mockResolvedValue({ id: "inhaber", role: "inhaber" });
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("hebt die Dateien auf und fragt, wohin sie sollen", async () => {
    const antwort = await teilen([new File(["%PDF-1"], "a.pdf"), new File([new Uint8Array(21 * 1024 * 1024)], "film.mov")]);
    expect(antwort.status).toBe(303);
    const ziel = new URL(antwort.headers.get("location")!, "https://buch.example.de");
    expect(ziel.pathname).toBe("/teilen");
    expect(ziel.searchParams.get("zugross")).toBe("1");
    const ids = JSON.parse(ziel.searchParams.get("datei")!) as string[];
    expect(ids).toHaveLength(1);
    const datei = await fertigerUpload("inhaber", ids[0]!);
    expect([datei.name, await datei.text()]).toEqual(["a.pdf", "%PDF-1"]);
    // Ein anderer Zugang kommt mit der Adresse nicht an die Datei
    await expect(fertigerUpload("andere", ids[0]!)).rejects.toThrow(/nicht gefunden/);
  });

  it("nimmt nichts von fremden Seiten, ohne Anmeldung oder von anderen Rollen", async () => {
    expect((await teilen([], { "sec-fetch-site": "cross-site" })).status).toBe(403);
    sessionUser.mockResolvedValue(null);
    expect((await teilen([])).headers.get("location")).toBe("/login");
    sessionUser.mockResolvedValue({ id: "v", role: "vertrieb" });
    expect((await teilen([])).status).toBe(403);
  });
});
