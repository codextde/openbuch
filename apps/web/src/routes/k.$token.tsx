import { createFileRoute } from "@tanstack/react-router";
import { PortalBelegSeite } from "../components/portal/PortalSeite.tsx";
import { PortalAbgelaufen, PortalZugang } from "../components/portal/PortalZugang.tsx";
import { getPortalSeite } from "../server/functions/kundenportal.ts";
import portalStile from "../styles/portal.css?url";

/**
 * Öffentliche Seite hinter einem Kundenlink. Den Inhalt liefert der Server beim Laden der Seite; danach lädt sie sich nach jeder
 * Änderung neu, denn das Cookie des Links gilt nur unter ihrer eigenen Adresse.
 */
export const Route = createFileRoute("/k/$token")({
  loader: ({ params }) => getPortalSeite({ data: params.token }),
  staleTime: Number.POSITIVE_INFINITY,
  head: ({ loaderData }) => ({
    meta: [{ title: loaderData?.art === "offen" ? `${loaderData.ansicht.beleg.titel} ${loaderData.ansicht.beleg.nummer}` : "Beleg" }],
    links: [{ rel: "stylesheet", href: portalStile }],
  }),
  component: Kundenlink,
});

function Kundenlink() {
  const seite = Route.useLoaderData();
  const { token } = Route.useParams();
  if (seite.art === "offen") return <PortalBelegSeite ansicht={seite.ansicht} token={token} />;
  if (seite.art === "abgelaufen") return <PortalAbgelaufen />;
  return <PortalZugang token={token} seite={seite} />;
}
