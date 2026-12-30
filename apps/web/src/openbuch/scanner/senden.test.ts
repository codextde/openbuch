import { describe, expect, it } from "vitest";
import { reiheImFenster, type Wartender } from "./ablage.ts";
import { leereReihe } from "./senden.ts";

const scan = (n: number, konto = "max"): Wartender => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  konto,
  name: `Scan ${n}ä.pdf`,
  erstellt: n,
  seiten: 1,
  groesse: 3,
});

async function reiheMit(...scans: Wartender[]) {
  const reihe = reiheImFenster();
  for (const [i, wartender] of scans.entries()) await reihe.ein(wartender, new Uint8Array([i, 1, 2]));
  return reihe;
}

interface Anfrage {
  id: string;
  sha: string | null;
  bytes: number[];
}

/** Ein Server, der je Anfrage die nächste Antwort gibt; die letzte bleibt */
function server(...antworten: (() => Response)[]) {
  const anfragen: Anfrage[] = [];
  const holen = (async (_adresse: string, { headers, body }: { headers: Record<string, string>; body: Uint8Array }) => {
    anfragen.push({ id: headers["x-scan-id"]!, sha: headers["x-scan-sha256"] ?? null, bytes: [...body] });
    return antworten[Math.min(anfragen.length, antworten.length) - 1]!();
  }) as unknown as typeof fetch;
  return { holen, anfragen };
}
const da = (id: string) => () => Response.json({ id, duplicate: false });
const netzWeg = () => {
  throw new TypeError("Failed to fetch");
};
const klartext = (text: string, status: number) => () => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8" } });

describe("Reihe leeren", () => {
  it("schickt in der Folge der Aufnahme und entfernt nur, was der Server bestätigt", async () => {
    const reihe = await reiheMit(scan(2), scan(1));
    const { holen, anfragen } = server(da("beleg-1"), da("beleg-2"));
    const bilanz = await leereReihe(reihe, { konto: "max" }, holen);
    expect(bilanz).toEqual({
      angekommen: [
        { scan: scan(1).id, beleg: "beleg-1" },
        { scan: scan(2).id, beleg: "beleg-2" },
      ],
    });
    expect(anfragen.map((a) => a.id)).toEqual([scan(1).id, scan(2).id]);
    expect(await reihe.wartende()).toEqual([]);
  });

  it("schickt nach einer verlorenen Antwort denselben Beleg mit derselben Kennung und denselben Bytes", async () => {
    const reihe = await reiheMit(scan(1), scan(2));
    // Der Server hat ihn angelegt, die Antwort kam nie an
    const { holen, anfragen } = server(netzWeg, () => Response.json({ id: "beleg-1", duplicate: true }), da("beleg-2"));
    expect(await leereReihe(reihe, {}, holen)).toEqual({ angekommen: [], halt: "netz" });
    expect(anfragen).toHaveLength(1);
    expect(await reihe.wartende()).toHaveLength(2);
    expect((await leereReihe(reihe, {}, holen)).angekommen).toHaveLength(2);
    expect(anfragen[1]).toEqual(anfragen[0]);
  });

  it.each([
    ["Anmeldeseite eines WLANs", () => new Response("<html>Willkommen im Hotel</html>", { headers: { "content-type": "text/html" } })],
    ["Proxy ohne App", () => new Response("Bad Gateway", { status: 502 })],
    ["fremde 403-Seite", () => new Response("<h1>Forbidden</h1>", { status: 403, headers: { "content-type": "text/html" } })],
    ["beschädigt angekommen", klartext("Der Scan kam unvollständig an.", 503)],
  ])("%s: der Beleg bleibt und gilt nicht als abgelehnt", async (_name, antwort) => {
    const reihe = await reiheMit(scan(1));
    expect(await leereReihe(reihe, {}, server(antwort).holen)).toEqual({ angekommen: [], halt: "netz" });
    expect((await reihe.wartende())[0]!.fehler).toBeUndefined();
  });

  it("hält ohne Anmeldung an, statt jeden Beleg einzeln abweisen zu lassen", async () => {
    const reihe = await reiheMit(scan(1), scan(2));
    const { holen, anfragen } = server(klartext("Nicht angemeldet", 401));
    expect((await leereReihe(reihe, {}, holen)).halt).toBe("anmelden");
    expect(anfragen).toHaveLength(1);
    expect(await reihe.wartende()).toHaveLength(2);
  });

  it("vermerkt den Grund einer Ablehnung, schickt die übrigen und versucht es nur auf Wunsch noch einmal", async () => {
    const reihe = await reiheMit(scan(1), scan(2));
    const { holen, anfragen } = server(klartext("Dein Zugang darf keine Belege hochladen.", 403), da("beleg-2"), da("beleg-1"));
    expect((await leereReihe(reihe, {}, holen)).angekommen).toEqual([{ scan: scan(2).id, beleg: "beleg-2" }]);
    expect((await reihe.wartende()).map((w) => w.fehler)).toEqual(["Dein Zugang darf keine Belege hochladen."]);
    await leereReihe(reihe, {}, holen);
    expect(anfragen).toHaveLength(2);
    expect((await leereReihe(reihe, { auchAbgelehnte: true }, holen)).angekommen).toHaveLength(1);
  });

  it("lässt die Belege eines anderen Zugangs liegen", async () => {
    const reihe = await reiheMit(scan(1, "erika"), scan(2, "max"));
    const { holen, anfragen } = server(da("beleg-2"));
    await leereReihe(reihe, { konto: "max" }, holen);
    expect(anfragen.map((a) => a.id)).toEqual([scan(2).id]);
    expect((await reihe.wartende()).map((w) => w.konto)).toEqual(["erika"]);
  });
});
