import { createFileRoute } from "@tanstack/react-router";
import { BelegHochladen } from "../components/BelegHochladen.tsx";
import { tabTitel } from "../lib/tab-titel.ts";
import { NEVER_FRAMED_HEADERS } from "../server/security-headers.ts";

/** Öffentlich: Belege über einen Link des KI-Assistenten hochladen. Das Token steht hinter dem #, der Server sieht es hier nicht */
export const Route = createFileRoute("/hochladen")({
  head: () => ({ meta: [{ title: tabTitel("Belege hochladen") }] }),
  headers: () => ({ ...NEVER_FRAMED_HEADERS, "Referrer-Policy": "no-referrer" }),
  component: BelegHochladen,
});
