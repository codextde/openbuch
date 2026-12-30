import { createFileRoute } from "@tanstack/react-router";
import { tabTitel } from "../../lib/tab-titel.ts";
import { AnDieBank } from "../../openbuch/zahlungen/AnDieBank.tsx";
import { getAuftraege, getDauerauftraege } from "../../server/functions/zahlungsauftraege.ts";
import styles from "../../styles/zahlungen.css?url";

export const Route = createFileRoute("/_app/ueberweisungen_/bank")({
  loader: async () => {
    const [auftraege, dauerauftraege] = await Promise.all([getAuftraege(), getDauerauftraege()]);
    return { auftraege, dauerauftraege };
  },
  head: () => ({ meta: [{ title: tabTitel("Überweisungen an die Bank") }], links: [{ rel: "stylesheet", href: styles }] }),
  component: BankSeite,
});

function BankSeite() {
  return <AnDieBank data={Route.useLoaderData()} />;
}
