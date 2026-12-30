import { beforeAll, expect, it } from "vitest";
import type { z } from "zod";

/* Regeln für die ganze OpenAPI-Beschreibung, die erzeugte Clients brauchen */

type Schema = Record<string, unknown>;
type Vorgang = {
  parameters?: { name: string; in: string }[];
  requestBody?: { content: Record<string, { schema: Schema }> };
  responses: Record<string, { description: string; headers?: Record<string, unknown> }>;
};

let doc: ReturnType<typeof import("../openapi.ts").openApiDocument>;
let routen: typeof import("../routes.ts").API_ROUTES;

beforeAll(async () => {
  Object.assign(process.env, {
    DATABASE_URL: process.env.DATABASE_URL ?? "postgres://localhost/haben",
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "x".repeat(32),
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL ?? "https://haben.example.de",
    HABEN_ENCRYPTION_KEY: process.env.HABEN_ENCRYPTION_KEY ?? Buffer.alloc(32).toString("base64"),
  });
  doc = (await import("../openapi.ts")).openApiDocument();
  routen = (await import("../routes.ts")).API_ROUTES;
}, 60_000);

const vorgaenge = (methode: string) =>
  Object.entries(doc.paths).flatMap(([pfad, wege]) =>
    (wege as Record<string, Vorgang>)[methode] ? [[pfad, (wege as Record<string, Vorgang>)[methode]!] as const] : [],
  );

/** Wege zu jedem `default` unter einem Schema, auch über Verweise */
function vorgaben(wert: unknown, weg: string, gesehen: readonly string[] = []): string[] {
  if (Array.isArray(wert)) return wert.flatMap((teil, i) => vorgaben(teil, `${weg}[${i}]`, gesehen));
  if (typeof wert !== "object" || wert === null) return [];
  const { $ref: verweis, ...felder } = wert as Schema;
  if (typeof verweis === "string") {
    const name = verweis.split("/").at(-1)!;
    return gesehen.includes(name) ? [] : vorgaben((doc.components.schemas as Record<string, unknown>)[name], `${weg}>${name}`, [...gesehen, name]);
  }
  return Object.entries(felder).flatMap(([name, teil]) =>
    name === "default" && !weg.endsWith(".properties") ? [weg] : vorgaben(teil, `${weg}.${name}`, gesehen),
  );
}

it("nennt in keinem PATCH eine Vorgabe: Ein erzeugter Client schickte sie mit und leerte gespeicherte Felder", () => {
  const patches = vorgaenge("patch");
  expect(patches.length).toBeGreaterThan(8);
  const gefunden = patches.flatMap(([pfad, { requestBody }]) => Object.values(requestBody?.content ?? {}).flatMap(({ schema }) => vorgaben(schema, pfad)));
  expect(gefunden).toEqual([]);
});

it("beschreibt an jedem POST den Idempotency-Key samt 409 und an jeder Antwort 429, wann es weitergeht", () => {
  const posts = vorgaenge("post");
  expect(posts.length).toBeGreaterThan(30);
  for (const [pfad, { parameters, responses }] of posts) {
    expect(parameters, pfad).toContainEqual(expect.objectContaining({ name: "Idempotency-Key", in: "header", required: false }));
    expect(responses["409"]?.description, pfad).toContain("Idempotency-Key");
    expect(responses["409"]!.headers, pfad).toHaveProperty("Retry-After");
    const erfolg = Object.entries(responses).filter(([status]) => status.startsWith("2"));
    for (const [status, antwort] of erfolg) expect(antwort.headers, `${pfad} ${status}`).toHaveProperty("Idempotency-Replayed");
  }
  for (const [pfad, { parameters, responses }] of vorgaenge("get")) {
    expect(responses["429"]!.headers, pfad).toHaveProperty("Retry-After");
    expect(parameters?.map(({ name }) => name) ?? [], pfad).not.toContain("Idempotency-Key");
  }
});

it("lehnt an jeder Liste einen unbekannten Parameter ab, statt ihn zu überlesen", () => {
  const mitFiltern = routen.filter((route) => route.query);
  expect(mitFiltern.length).toBeGreaterThan(12);
  const nachlaessig = mitFiltern.filter(({ query }) => {
    const { error } = (query as z.ZodType).safeParse({ gibtEsNicht: "1" });
    return !error?.issues.some(({ code }) => code === "unrecognized_keys");
  });
  expect(nachlaessig.map(({ method, path }) => `${method} ${path}`)).toEqual([]);
});
