import { type ComponentProps, useState } from "react";
import { Icon } from "../../components/Icon.tsx";

/** Passwortfeld mit Knopf zum Zeigen der Eingabe. Dessen Name nennt das Feld nicht, sonst fände es `getByLabel` doppelt */
export function PasswortEingabe(props: Omit<ComponentProps<"input">, "type">) {
  const [sichtbar, setSichtbar] = useState(false);
  return (
    <span className="passwort-eingabe">
      <input {...props} type={sichtbar ? "text" : "password"} autoCapitalize="none" autoCorrect="off" spellCheck={false} />
      <button
        type="button"
        className="btn btn-ghost btn-icon"
        aria-pressed={sichtbar}
        aria-label="Eingabe anzeigen"
        title="Eingabe anzeigen"
        onClick={() => setSichtbar(!sichtbar)}
      >
        <Icon name={sichtbar ? "eye-off" : "eye"} size={18} />
      </button>
    </span>
  );
}
