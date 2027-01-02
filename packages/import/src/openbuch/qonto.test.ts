import { describe, expect, it } from "vitest";
import { BelegdateiZuGross } from "./belegdatei.ts";
import { qontoAbruf, qontoBetrag, qontoClient, type QontoUmsatz } from "./qonto.ts";

/* Antworten nach der Beschreibung der Schnittstelle, Kennungen und Namen erfunden */

const umsatz = (id: string, mehr: Partial<QontoUmsatz> = {}): QontoUmsatz => ({
  id,
  amount: 42.5,
  side: "debit",
  operation_type: "card",
  currency: "EUR",
  label: "Papier Schmitt",
  settled_at: "2026-05-04T22:30:00.000Z",
  status: "completed",
  note: null,
  reference: null,
  transfer: null,
  income: null,
  direct_debit: null,
  ...mehr,
});

function api(antworte: (url: URL) => { status?: number; body: BodyInit; headers?: Record<string, string> }) {
  const aufrufe: { url: URL; init: RequestInit }[] = [];
  const holen = (async (adresse: string, init: RequestInit) => {
    const url = new URL(adresse);
    aufrufe.push({ url, init });
    const { status = 200, body, headers } = antworte(url);
    return new Response(body, { status, ...(headers ? { headers } : {}) });
  }) as unknown as typeof fetch;
  return { aufrufe, client: qontoClient({ login: "firma-1234", zugang: "geheim", fetch: holen, sleep: async () => {} }) };
}

describe("Qonto-Client", () => {
  it("liest alle Seiten und zerlegt lange Zeiträume; ein Umsatz auf zwei Seiten zählt einmal", async () => {
    const { aufrufe, client } = api((url) => {
      const seite = Number(url.searchParams.get("page"));
      return { body: JSON.stringify({ transactions: [umsatz(`u${seite}`)], meta: { next_page: seite < 2 ? seite + 1 : null } }) };
    });
    const liste = await client.umsaetze("konto", "2026-01-01", "2026-05-31", { mitDatei: true });
    expect(liste.map((u) => u.id)).toEqual(["u1", "u2"]);
    expect(aufrufe).toHaveLength(4);
    const { url, init } = aufrufe[0]!;
    expect((init.headers as Record<string, string>).authorization).toBe("firma-1234:geheim");
    expect(url.searchParams.get("includes[]")).toBe("attachments");
    // Der Rand liegt in UTC: ein Tag Zugabe vorn, das nächste Fenster schließt an
    expect(url.searchParams.get("settled_at_from")).toBe("2025-12-31T00:00:00.000Z");
    expect(url.searchParams.get("settled_at_to")).toBe("2026-03-30T23:59:59.999Z");
    expect(aufrufe[2]!.url.searchParams.get("settled_at_from")).toBe("2026-03-31T00:00:00.000Z");
  });

  it("schickt den Schlüssel nicht zur Datei, verlangt https und eine erträgliche Größe", async () => {
    const { aufrufe, client } = api(() => ({ body: new Uint8Array([1, 2, 3]) }));
    expect(await client.datei("https://dateien.example/1", 10)).toEqual(new Uint8Array([1, 2, 3]));
    expect(aufrufe[0]!.init.headers).toBeUndefined();
    await expect(client.datei("https://dateien.example/1", 2)).rejects.toBeInstanceOf(BelegdateiZuGross);
    await expect(client.datei("http://dateien.example/1", 10)).rejects.toThrow("sichere Adresse");
  });
});

describe("Qonto als Lieferung", () => {
  const konto = { id: "konto", iban: "DE02120300000000202051", name: "Geschäft", currency: "EUR" };
  const abruf = (umsaetze: QontoUmsatz[]) =>
    qontoAbruf({ konto, umsaetze, von: "2026-05-01", bis: "2026-05-31", fetchedAt: "2026-05-31T10:00:00+02:00", fetchId: "f1" });

  it("übernimmt Vorzeichen, deutschen Tag, IBAN und Verwendungszweck; was davor oder danach liegt, fehlt", () => {
    const { batch, statement } = abruf([
      umsatz("a"),
      umsatz("b", {
        side: "credit",
        amount: 119,
        operation_type: "income",
        reference: "RE-1001",
        label: "Müller GmbH",
        income: { counterparty_account_number: "DE75 5121 0800 1245 1261 99", counterparty_account_number_format: "IBAN" },
      }),
      umsatz("c", { local_amount: 45, local_currency: "USD", note: "Reise" }),
      umsatz("d", { operation_type: "qonto_fee", label: "Qonto", amount: 9 }),
      umsatz("davor", { settled_at: "2026-04-30T10:00:00.000Z" }),
    ]);
    expect(statement.transactions.map((t) => [t.bookingDate, t.amount, t.purpose])).toEqual([
      ["2026-05-05", -4250, "Kartenzahlung"],
      ["2026-05-05", 11900, "RE-1001"],
      ["2026-05-05", -4250, "Reise · 45 USD"],
      ["2026-05-05", -900, "Gebühr"],
    ]);
    expect(statement.transactions[1]!.counterpartyIban).toBe("DE75512108001245126199");
    expect(batch.movements.map((m) => m.kind)).toEqual(["payment", "payment", "payment", "fee"]);
    expect(batch.unsupported).toEqual([]);
  });

  it("lässt eine andere Währung sichtbar stehen und rundet keinen Betrag", () => {
    expect(abruf([umsatz("a", { currency: "USD" })]).batch.unsupported[0]).toMatchObject({ sourceEventId: "a", bookingDate: "2026-05-05" });
    expect(qontoBetrag({ amount: 0.1 + 0.2, side: "credit" })).toBeNull();
  });
});
