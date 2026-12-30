import { afterEach, expect, it, vi } from "vitest";

afterEach(() => {
  vi.useRealTimers();
});

/** Die Datenbank prüft die Umgebung beim Import; verbunden wird erst bei einer Abfrage (wie in csrf.test.ts) */
const umgebung = () =>
  Object.assign(process.env, {
    DATABASE_URL: "postgres://localhost/haben",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "https://haben.example.de",
    HABEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
  });

it("startet keinen neuen Takt, solange der vorige läuft (langsame Datenbank, erster Abgleich)", async () => {
  vi.useFakeTimers();
  umgebung();
  delete (globalThis as { __habenWebhooks?: boolean }).__habenWebhooks;
  const { zustellerStarten } = await import("./zustellen.ts");
  let abgleiche = 0;
  // Der Abgleich endet in diesem Test nie
  zustellerStarten(() => {
    abgleiche++;
    return new Promise(() => {});
  });
  await vi.advanceTimersByTimeAsync(60_000);
  expect(abgleiche).toBe(1);
});

it("wartet im Takt nicht auf das Senden: Ein Empfänger, der nie antwortet, hält das Melden nicht auf", async () => {
  vi.useFakeTimers();
  umgebung();
  // Beim Senden kommt in diesem Test nichts zurück: jede Abfrage und jeder Aufruf an ihr hängt für immer
  const haengt: object = new Proxy(() => {}, { get: (_, name) => (name === "then" ? () => {} : haengt), apply: () => haengt });
  vi.doMock("../../db/index.ts", async (original) => ({ ...(await original<object>()), db: haengt }));
  vi.resetModules();
  delete (globalThis as { __habenWebhooks?: boolean }).__habenWebhooks;
  const { zustellerStarten } = await import("./zustellen.ts");
  const abgleich = vi.fn(async () => {});
  zustellerStarten(abgleich);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(abgleich).toHaveBeenCalledTimes(4);
});
