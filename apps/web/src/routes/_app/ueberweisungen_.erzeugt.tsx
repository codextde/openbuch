import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../../lib/tab-titel.ts";
import { textInAdresse } from "../../lib/text-in-adresse.ts";
import { Erzeugt } from "../../openbuch/zahlungen/Erzeugt.tsx";
import { getErzeugt } from "../../server/functions/zahlungen.ts";
import styles from "../../styles/zahlungen.css?url";

const tag = z.optional(z.string().check(z.regex(/^\d{4}-\d{2}-\d{2}$/)));

const searchSchema = z.object({
  suche: z.optional(textInAdresse(z.string().check(z.maxLength(100)))),
  konto: z.optional(z.uuid()),
  art: z.optional(z.enum(["beleg", "frei", "eigen", "lohn", "steuer"])),
  von: tag,
  bis: tag,
});

export const Route = createFileRoute("/_app/ueberweisungen_/erzeugt")({
  validateSearch: searchSchema,
  loaderDeps: ({ search }) => search,
  loader: ({ deps }) => getErzeugt({ data: deps }),
  head: () => ({ meta: [{ title: tabTitel("Erzeugte Überweisungen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: ErzeugtSeite,
});

function ErzeugtSeite() {
  return <Erzeugt data={Route.useLoaderData()} filter={Route.useSearch()} />;
}
