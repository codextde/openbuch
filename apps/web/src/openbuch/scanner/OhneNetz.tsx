import { useId, useState } from "react";

/** Der Schalter „Ohne Netz scannen“ mit dem Satz, was dabei auf dem Gerät liegt */
export function OhneNetzSchalter({ an, moeglich, onAendern }: { an: boolean; moeglich: boolean; onAendern: (an: boolean) => Promise<void> }) {
  const id = useId();
  // Das Kästchen folgt dem Finger sofort; scheitert das Umschalten, springt es zurück
  const [wunsch, setWunsch] = useState<boolean | null>(null);
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={wunsch ?? an}
          disabled={wunsch !== null || !moeglich}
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
          ? "Scans warten verschlüsselt auf diesem Gerät, bis OpenBuch erreichbar ist, auch wenn du den Browser beendest. Danach werden sie dort gelöscht."
          : "Das braucht eine Adresse mit HTTPS und einen Browser, der Daten aufbewahren darf; im privaten Fenster geht es nicht."}
      </p>
    </div>
  );
}
