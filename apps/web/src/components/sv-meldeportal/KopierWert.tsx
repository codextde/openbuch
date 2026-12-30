import { useState } from "react";
import { copyText } from "../../lib/zwischenablage.ts";
import { Icon } from "../Icon.tsx";

/** Wert zum Eintragen im Portal: ein Klick legt ihn in die Zwischenablage */
export function KopierWert({ name, wert }: { name: string; wert: string }) {
  const [stand, setStand] = useState<"" | "kopiert" | "fehler">("");
  return (
    <>
      <button
        type="button"
        className="kopierwert"
        aria-label={`${name}: ${wert} kopieren`}
        onClick={async () => {
          setStand((await copyText(wert)) ? "kopiert" : "fehler");
          window.setTimeout(() => setStand(""), 2000);
        }}
      >
        <span>{wert}</span>
        <Icon name={stand === "kopiert" ? "check" : "duplicate"} size={14} />
      </button>
      <span role="status" className={stand === "fehler" ? "small" : "visually-hidden"}>
        {stand === "kopiert" && "Kopiert"}
        {stand === "fehler" && "Kopieren ging nicht; markier den Wert von Hand"}
      </span>
    </>
  );
}
