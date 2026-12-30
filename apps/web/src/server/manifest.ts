import type { Marke } from "./betreiber-verzeichnis.ts";
import { aktuelleFirma, firmenPfad, HAUPT_NR } from "./firmen/kontext.ts";
import standard from "./manifest.json";

/**
 * Mit mehreren Firmen ist jede eine eigene App: Ihr Name steht im Teilen-Menü, und die Kurzbefehle öffnen sie. Die App von vor der
 * zweiten Firma ist am `id` als die der ersten zu erkennen. Ohne Recht auf die Firma fehlt `name`, und nichts verrät, ob es sie gibt.
 */
function eigeneApp(name: string | null) {
  const pfad = firmenPfad();
  if (!pfad) return {};
  return {
    ...(name ? { name, short_name: name } : {}),
    id: name && aktuelleFirma().nr === HAUPT_NR ? standard.start_url : `${pfad}/`,
    start_url: `${pfad}/`,
    scope: `${pfad}/`,
    shortcuts: standard.shortcuts.map((eintrag) => ({ ...eintrag, url: pfad + eintrag.url })),
    share_target: { ...standard.share_target, action: pfad + standard.share_target.action },
  };
}

export function manifest({ produktname, icon, maskierbar, symbol, themeColor, backgroundColor }: Marke, firma: string | null = null) {
  const eigeneIcons = [
    ...(icon ? [{ src: icon, sizes: "512x512", type: "image/png" }] : []),
    ...(maskierbar ? [{ src: maskierbar, sizes: "512x512", type: "image/png", purpose: "maskable" }] : []),
    ...(symbol ? [{ src: symbol, sizes: "any", type: "image/svg+xml" }] : []),
  ];
  return Response.json(
    {
      ...standard,
      ...(produktname ? { name: produktname, short_name: produktname } : {}),
      ...(themeColor ? { theme_color: themeColor } : {}),
      ...(backgroundColor ? { background_color: backgroundColor } : {}),
      icons: eigeneIcons.length ? eigeneIcons : standard.icons,
      ...eigeneApp(firma),
    },
    { headers: { "Content-Type": "application/manifest+json", "Cache-Control": firmenPfad() ? "private, no-cache" : "no-cache" } },
  );
}
