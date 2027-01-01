import { createFileRoute, redirect } from "@tanstack/react-router";
import { getErklaerungsjahr } from "../../../server/functions/erstes-jahr.ts";

/** Ohne Jahr: das Vorjahr, für das die Erklärungen jetzt fällig sind; im ersten Jahr der Bücher dieses */
export const Route = createFileRoute("/_app/jahreserklaerung/")({
  beforeLoad: async () => {
    throw redirect({ to: "/jahreserklaerung/$jahr", params: { jahr: String(await getErklaerungsjahr()) } });
  },
});
