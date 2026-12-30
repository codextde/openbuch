import { createFileRoute } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { Vorlagen } from "../../openbuch/zahlungen/Vorlagen.tsx";
import { getVorlagen } from "../../server/functions/zahlungen.ts";
import styles from "../../styles/zahlungen.css?url";

export const Route = createFileRoute("/_app/ueberweisungen_/vorlagen")({
  loader: () => getVorlagen(),
  head: () => ({ meta: [{ title: tabTitel("Überweisungsvorlagen") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: VorlagenSeite,
});

function VorlagenSeite() {
  return <Vorlagen data={Route.useLoaderData()} />;
}
