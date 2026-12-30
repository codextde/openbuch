import { i18nLoader } from "@astrojs/starlight/loaders";
import { i18nSchema } from "@astrojs/starlight/schema";
import { defineCollection } from "astro:content";
import { titles } from "@speicherstadt/docs";
import { docsLoader, pageSchema } from "@speicherstadt/docs/content";
import { nav } from "../../src/nav.ts";
import { hilfeNav } from "../nav.ts";

export const collections = {
  i18n: defineCollection({ loader: i18nLoader(), schema: i18nSchema() }),
  docs: defineCollection({
    loader: docsLoader({ titles: titles(hilfeNav(nav), ["de"]), pattern: ["*.md", "adr/*.md"], docsDir: "quelle" }),
    schema: pageSchema,
  }),
};
