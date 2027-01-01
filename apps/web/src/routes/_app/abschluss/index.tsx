import { createFileRoute, redirect } from "@tanstack/react-router";
import { getAbschlussjahr } from "../../../server/functions/erstes-jahr.ts";

/** Ohne Jahr: das Vorjahr, dessen Abschluss jetzt ansteht; im ersten Jahr der Bücher dieses */
export const Route = createFileRoute("/_app/abschluss/")({
  beforeLoad: async () => {
    throw redirect({ to: "/abschluss/$jahr", params: { jahr: String(await getAbschlussjahr()) } });
  },
});
