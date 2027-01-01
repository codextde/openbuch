import type { Plugin } from "vite";

/*
 * Der Router enthält von jeder Seite, was vor ihrer Komponente gebraucht wird (scripts/startcode/regel.ts). Von selbst bekäme jede Seite dafür eine
 * eigene Datei mit der Liste aller Dateien, die sie nachlädt. Deren Namen enden auf einen Hash und lassen sich kaum komprimieren: bei rund 200
 * Seiten mehr als ein Drittel des Codes beim Start. In einer gemeinsamen Datei steht jeder Name nur einmal.
 */
const SEITE = /\/apps\/web\/src\/routes\/(?:[^?]+\/)?[^/?-][^/?]*\.tsx$/;

export function openbuchStartcode(): Plugin {
  return {
    name: "openbuch-startcode",
    apply: "build",
    configEnvironment(name) {
      if (name !== "client") return;
      const groups = [
        // Lädt der Einstieg vor den Seiten und darf sie nicht mitbringen: Er stellt erst Zod ein (src/client.tsx)
        { name: "einstieg", tags: ["$initial" as const], test: (id: string) => !id.endsWith("/src/client.tsx"), priority: 1 },
        { name: "routen", test: SEITE },
      ];
      return { build: { rolldownOptions: { output: { codeSplitting: { groups } } } } };
    },
  };
}
