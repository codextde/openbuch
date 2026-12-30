import { beforeEach, expect, it } from "vitest";
import { limited, limitGroesseForTests, resetLimitForTests } from "./oauth-grenze.ts";

const von = (ip: string) => new Request("http://localhost:3000/api/oauth/token", { method: "POST", headers: { "x-forwarded-for": ip } });

// Die Adresse ermittelt client-ip.ts, und das prüft die Umgebung
Object.assign(process.env, {
  DATABASE_URL: "postgres://localhost/haben",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "https://haben.example.de",
  HABEN_ENCRYPTION_KEY: Buffer.alloc(32).toString("base64"),
});

beforeEach(resetLimitForTests);

it("merkt sich eine abgelehnte Anfrage nicht: Tausende davon kosten keinen Speicher und verlängern die Sperre nicht", () => {
  const start = 1_000_000;
  expect(Array.from({ length: 30 }, (_, i) => limited(von("203.0.113.7"), "token", 30, 60_000, start + i)).some(Boolean)).toBe(false);
  for (const i of Array.from({ length: 5_000 }).keys()) expect(limited(von("203.0.113.7"), "token", 30, 60_000, start + 100 + i)).toBe(true);
  expect(limitGroesseForTests()).toBe(30);
  expect(limited(von("203.0.113.7"), "token", 30, 60_000, start + 60_100)).toBe(false);
});

it("vergisst Adressen, deren Fenster vorbei ist", () => {
  for (const i of Array.from({ length: 5_000 }).keys()) limited(von(`198.18.${i >> 8}.${i & 255}`), "token", 30, 60_000, 1_000);
  expect(limitGroesseForTests()).toBe(5_000);
  limited(von("203.0.113.7"), "token", 30, 60_000, 1_000 + 3_600_001);
  expect(limitGroesseForTests()).toBe(1);
});
