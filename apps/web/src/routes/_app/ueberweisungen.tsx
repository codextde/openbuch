import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod/mini";
import { tabTitel } from "../../lib/tab-titel.ts";
import { textInAdresse } from "../../lib/text-in-adresse.ts";
import { Vorbereitet } from "../../openbuch/zahlungen/Vorbereitet.tsx";
import { getVorbereitet } from "../../server/functions/zahlungen.ts";
import { getSenden } from "../../server/functions/zahlungsauftraege.ts";
import styles from "../../styles/zahlungen.css?url";

const searchSchema = z.object({
  suche: z.optional(textInAdresse(z.string().check(z.maxLength(100)))),
  art: z.optional(z.enum(["beleg", "frei", "eigen", "lohn", "steuer"])),
  faellig: z.optional(z.enum(["7", "30", "ueberfaellig"])),
  /** Nur diese Überweisung, schon ausgewählt: „Jetzt überweisen“ am Beleg */
  zahlung: z.optional(z.string().check(z.maxLength(60))),
  skonto: z.optional(z.boolean()),
});

export const Route = createFileRoute("/_app/ueberweisungen")({
  validateSearch: searchSchema,
  loader: async () => {
    const [vorbereitet, senden] = await Promise.all([getVorbereitet(), getSenden()]);
    return { ...vorbereitet, senden };
  },
  head: () => ({ meta: [{ title: tabTitel("Überweisungen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: VorbereitetSeite,
});

function VorbereitetSeite() {
  return <Vorbereitet data={Route.useLoaderData()} filter={Route.useSearch()} />;
}
