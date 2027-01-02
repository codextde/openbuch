import { expect, it, vi } from "vitest";
import { benachrichtigungsJob } from "./scheduler-openbuch.ts";

it("meldet jede Minute einen Ausfall der TSE, bevor Mitteilungen und E-Mails hinausgehen", async () => {
  const meldeLadenkasse = vi.fn(async () => {});
  const versendePush = vi.fn(async () => 0);
  const versendeMails = vi.fn(async () => ({ mails: 0, fehler: [] }));
  const job = benachrichtigungsJob({ erinnereAnAufgaben: async () => {}, meldeLadenkasse, versendePush, versendeMails });
  expect(await job.run()).toBe(true);
  for (const danach of [versendePush, versendeMails]) expect(meldeLadenkasse).toHaveBeenCalledBefore(danach);
});
