import { useId, useState } from "react";

interface Props {
  an: boolean;
  /** Ob dieser Browser Scans aufbewahren kann */
  moeglich: boolean;
  /** OpenBuch antwortet gerade nicht */
  getrennt?: boolean;
  onAendern: (an: boolean) => Promise<void>;
}

/** Der Schalter „Ohne Netz scannen“ mit dem Satz, was dabei auf dem Gerät liegt */
export function OhneNetzSchalter({ an, moeglich, getrennt = false, onAendern }: Props) {
  const id = useId();
  // Beim Einschalten lädt der Browser die Seite für unterwegs vom Server
  const nochNicht = getrennt && !an;
  // Das Kästchen folgt dem Finger sofort; scheitert das Umschalten, springt es zurück
  const [wunsch, setWunsch] = useState<boolean | null>(null);
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={wunsch ?? an}
          disabled={wunsch !== null || !moeglich || nochNicht}
          aria-describedby={id}
          onChange={async (event) => {
            const neu = event.currentTarget.checked;
            setWunsch(neu);
            await onAendern(neu).finally(() => setWunsch(null));
          }}
        />
        Ohne Netz scannen
      </label>
      <p id={id} className="field-hint">
        {moeglich
          ? nochNicht
            ? "Einschalten geht erst, wenn OpenBuch wieder erreichbar ist: Dabei lädt es die Seite für unterwegs."
            : "Scans warten verschlüsselt auf diesem Gerät, bis OpenBuch erreichbar ist, auch wenn du den Browser beendest. Danach werden sie dort gelöscht."
          : "Das braucht eine Adresse mit HTTPS und einen Browser, der Daten aufbewahren darf; im privaten Fenster geht es nicht."}
      </p>
    </div>
  );
}
