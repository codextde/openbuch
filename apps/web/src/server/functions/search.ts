import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware, readMiddleware } from "../middleware.ts";
import { sucheFuer } from "../rechte/suche.ts";
import { setArchiveSearch } from "../modules/stammdaten/index.ts";
import { type CommandPaletteResult, type SearchGroup, type RecentPaletteItem, resolveRecentPalette, runCommandPaletteSearch } from "./search-query.ts";

export type { CommandPaletteResult, SearchGroup, RecentPaletteItem };

const searchQuerySchema = z.object({
  query: z.string().trim().max(100),
});

export const searchCommandPalette = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(searchQuerySchema)
  .handler(async ({ data, context }) => {
    const { role, gruppen } = sucheFuer(context.user);
    return runCommandPaletteSearch(data.query, role, gruppen);
  });

const recentSchema = z.array(z.object({ type: z.enum(["contact", "invoice", "quote", "document"]), id: z.uuid() })).max(8);

export const getRecentPaletteItems = createServerFn({ method: "GET" })
  .middleware([readMiddleware])
  .validator(recentSchema)
  .handler(({ data, context }) => {
    const { role, sieht } = sucheFuer(context.user);
    return resolveRecentPalette(
      data.filter((item) => sieht(item.type)),
      role,
    );
  });

export const saveArchiveSearch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.object({ enabled: z.boolean() }))
  .handler(({ data, context }) => setArchiveSearch(context.user.email, data.enabled));
