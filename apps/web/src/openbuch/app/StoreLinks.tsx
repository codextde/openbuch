import { STORE_LINKS } from "./vertrag.ts";

const NAMEN = { ios: "iPhone und iPad: App Store", android: "Android: Google Play" } as const;

/** Links in die Stores; nichts, solange es die App dort nicht gibt */
export function StoreLinks() {
  const links = (["ios", "android"] as const).filter((system) => STORE_LINKS[system]);
  if (links.length === 0) return null;
  return (
    <div className="actions">
      {links.map((system) => (
        <a key={system} href={STORE_LINKS[system]} className="btn">
          {NAMEN[system]}
        </a>
      ))}
    </div>
  );
}
