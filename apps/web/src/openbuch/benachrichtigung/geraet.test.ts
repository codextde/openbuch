import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as pfad from "../firmen/pfad.ts";
import { gemerktesAbo, meldeGeraetAb, meldeGeraetAn, merkePerson, schalteHierAus, uebernimmFrueheres } from "./geraet.ts";

/* Ein Browser, mehrere Firmen: Die Anmeldung beim Dienst teilen sie sich, eingeschaltet wird je Firma */

/** Browser mit der einen Anmeldung, die er je Adresse zulässt; ein anderer Schlüssel braucht eine neue */
function browser() {
  const stand: { abo: { endpoint: string; schluessel: string } | null; nr: number } = { abo: null, nr: 0 };
  const alsAbo = (abo: { endpoint: string }) => ({
    endpoint: abo.endpoint,
    toJSON: () => ({ endpoint: abo.endpoint, keys: { p256dh: "p", auth: "a" } }),
    unsubscribe: async () => {
      stand.abo = null;
      return true;
    },
  });
  const pushManager = {
    getSubscription: async () => stand.abo && alsAbo(stand.abo),
    subscribe: async ({ applicationServerKey: schluessel }: { applicationServerKey: string }) => {
      if (stand.abo && stand.abo.schluessel !== schluessel) throw new DOMException("anderer Schlüssel", "InvalidStateError");
      stand.abo ??= { endpoint: `https://dienst.example/${++stand.nr}`, schluessel };
      return alsAbo(stand.abo);
    },
  };
  const registrierung = { pushManager };
  vi.stubGlobal("window", { PushManager: class {}, Notification: class {} });
  vi.stubGlobal("Notification", { requestPermission: async () => "granted" });
  vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(registrierung), getRegistration: async () => registrierung } });
  return stand;
}

/** `Object.keys` nennt die Schlüssel wie beim echten; die Methoden stehen daneben */
function speicher(): void {
  const werte: Record<string, string> = {};
  const methoden = {
    getItem: (name: string) => werte[name] ?? null,
    setItem: (name: string, wert: string) => void Object.assign(werte, { [name]: wert }),
    removeItem: (name: string) => void Reflect.deleteProperty(werte, name),
  };
  vi.stubGlobal("localStorage", new Proxy(werte, { get: (_ziel, name) => Reflect.get(methoden, name) as unknown }));
}

const firma = (anfang: string) => vi.spyOn(pfad, "firmenPfad").mockReturnValue(anfang);

describe("Mitteilungen dieses Browsers mit mehreren Firmen", () => {
  // let: je Test ein neuer Browser
  let stand: ReturnType<typeof browser>;
  beforeEach(() => {
    stand = browser();
    speicher();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("nimmt für die zweite Firma dieselbe Anmeldung und lässt sie beim Ausschalten der einen für die andere stehen", async () => {
    firma("/f/erste");
    const erste = await meldeGeraetAn("k1");
    merkePerson("ina");
    firma("/f/zweite");
    expect(await gemerktesAbo()).toMatchObject({ fuer: "ina", wo: "anderswo" });
    expect(await meldeGeraetAn("k1")).toEqual(erste);
    merkePerson("ina");
    expect(await gemerktesAbo()).toMatchObject({ fuer: "ina", wo: "hier" });
    await schalteHierAus();
    expect(stand.abo?.endpoint).toBe(erste!.adresse);
    firma("/f/erste");
    expect(await gemerktesAbo()).toMatchObject({ wo: "hier" });
    await schalteHierAus();
    expect([stand.abo, await gemerktesAbo()]).toEqual([null, null]);
  });

  it("meldet nach einem neuen Schlüssel neu an und beim Abmelden alle Firmen ab", async () => {
    firma("/f/erste");
    const erste = await meldeGeraetAn("k1");
    merkePerson("ina");
    firma("/f/zweite");
    expect((await meldeGeraetAn("k2"))!.adresse).not.toBe(erste!.adresse);
    merkePerson("ina");
    await meldeGeraetAb();
    firma("/f/erste");
    expect([stand.abo, await gemerktesAbo()]).toEqual([null, null]);
  });

  it("kennt noch, was vor der zweiten Firma eingeschaltet war, und schreibt es unter deren Adresse", async () => {
    firma("");
    await meldeGeraetAn("k1");
    merkePerson("ina");
    expect(await gemerktesAbo()).toMatchObject({ wo: "hier" });
    firma("/f/erste");
    expect(await gemerktesAbo()).toMatchObject({ fuer: "ina", wo: "frueher" });
    uebernimmFrueheres("ina");
    expect(await gemerktesAbo()).toMatchObject({ wo: "hier" });
    firma("/f/zweite");
    expect(await gemerktesAbo()).toMatchObject({ wo: "anderswo" });
  });
});
