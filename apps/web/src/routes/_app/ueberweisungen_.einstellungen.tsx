import { createFileRoute } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { Zahlungseinstellungen } from "../../openbuch/zahlungen/Einstellungen.tsx";
import { getZahlungseinstellungen } from "../../server/functions/zahlungen.ts";
import styles from "../../styles/zahlungen.css?url";

export const Route = createFileRoute("/_app/ueberweisungen_/einstellungen")({
  loader: () => getZahlungseinstellungen(),
  head: () => ({ meta: [{ title: tabTitel("Überweisungen einstellen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: EinstellungenSeite,
});

function EinstellungenSeite() {
  return <Zahlungseinstellungen data={Route.useLoaderData()} />;
}
