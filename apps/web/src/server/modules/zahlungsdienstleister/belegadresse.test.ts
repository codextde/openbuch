import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { qontoClients } from "../bank/openbuch/qonto.ts";
import { pleoZugriff } from "./pleo.ts";

/* Die Adresse einer Belegdatei nennt der Anbieter: Ins eigene Netz führt sie nie, auch nicht ohne HABEN_NUR_OEFFENTLICHE_ZIELE */

const INTERN = [
  "https://127.0.0.1:9/x",
  "https://localhost:9/x",
  "https://169.254.169.254/latest/meta-data",
  "https://10.0.0.1/x",
  "https://[::1]:9/x",
  "https://[fd12::1]/x",
];
const clients = {
  Pleo: () => pleoZugriff.client({ art: "schluessel", schluessel: "pleo-testschluessel" }),
  Qonto: () => qontoClients.neu("test", "zugang"),
};

describe.each(["Pleo", "Qonto"] as const)("Belegdatei von %s", (name) => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each(INTERN)("lädt nichts von %s", async (adresse) => {
    await expect(clients[name]().datei(adresse, 100)).rejects.toThrow(/eigenen? Netz|gesperrt|erreichbar/);
    expect(fetch).not.toHaveBeenCalled();
  });
});
