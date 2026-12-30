import { describe, expect, it } from "vitest";
import { reiheImFenster, type Wartender } from "./ablage.ts";
import { leereReihe } from "./senden.ts";

const ERSTE = { nr: 1, pfad: "/f/erste", name: "Erste GmbH" };
const ZWEITE = { nr: 2, pfad: "/f/zweite", name: "Zweite UG" };

const scan = (n: number, konto = "max", firma = ERSTE): Wartender => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  konto,
  firma,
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
  adresse: string;
  firma: string | undefined;
  id: string;
  sha: string | null;
  bytes: number[];
}

/** Ein Server, der je Anfrage die nächste Antwort gibt; die letzte bleibt */
function server(...antworten: (() => Response)[]) {
  const anfragen: Anfrage[] = [];
  const holen = (async (adresse: string, { headers, body }: { headers: Record<string, string>; body: Uint8Array }) => {
    anfragen.push({ adresse, firma: headers["x-scan-firma"], id: headers["x-scan-id"]!, sha: headers["x-scan-sha256"] ?? null, bytes: [...body] });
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

  it("schickt jeden Beleg in die Firma, in der er entstand; eine, die nicht antwortet, hält die andere nicht auf", async () => {
    const reihe = await reiheMit(scan(1), scan(2, "max", ZWEITE), scan(3));
    const anfragen: string[] = [];
    const holen = (async (adresse: string, { headers }: { headers: Record<string, string> }) => {
      anfragen.push(`${adresse} ${headers["x-scan-firma"]}`);
      return adresse.startsWith("/f/erste/") ? netzWeg() : Response.json({ id: "beleg-2", duplicate: false });
    }) as unknown as typeof fetch;
    expect(await leereReihe(reihe, { konto: "max" }, holen)).toEqual({ angekommen: [{ scan: scan(2).id, beleg: "beleg-2" }], halt: "netz" });
    expect(anfragen).toEqual(["/f/erste/api/belege/scan 1", "/f/zweite/api/belege/scan 2"]);
    expect((await reihe.wartende()).map((w) => w.id)).toEqual([scan(1).id, scan(3).id]);
  });

  it("schickt auf Wunsch nur die Belege einer Firma und lässt die übrigen liegen", async () => {
    const reihe = await reiheMit(scan(1), scan(2, "max", ZWEITE));
    const { holen, anfragen } = server(da("beleg-2"));
    await leereReihe(reihe, { konto: "max", firma: 2 }, holen);
    expect(anfragen.map((a) => a.adresse)).toEqual(["/f/zweite/api/belege/scan"]);
    expect((await reihe.wartende()).map((w) => w.firma.nr)).toEqual([1]);
  });

  it("ist jemand anderes angemeldet, warten dessen Vorgänger weiter und gelten nicht als abgelehnt", async () => {
    const reihe = await reiheMit(scan(1, "erika"), scan(2, "max"));
    const holen = (async (_adresse: string, { headers }: { headers: Record<string, string> }) =>
      headers["x-scan-konto"] === "max" ? da("beleg-2")() : klartext("Melde dich mit ihm an.", 401)()) as unknown as typeof fetch;
    expect(await leereReihe(reihe, {}, holen)).toEqual({ angekommen: [{ scan: scan(2).id, beleg: "beleg-2" }], halt: "anmelden" });
    expect((await reihe.wartende()).map((w) => w.fehler)).toEqual([undefined]);
  });
});
