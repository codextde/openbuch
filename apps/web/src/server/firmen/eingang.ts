import handler, { createServerEntry } from "@tanstack/react-start/server-entry";
import { mitFirma } from "./anfrage.ts";

/** Eingang des Servers (vite.config.ts): alle Seiten, Server Functions und Schnittstellen */
export default createServerEntry({ fetch: (request) => mitFirma(request, (r) => handler.fetch(r)) });
