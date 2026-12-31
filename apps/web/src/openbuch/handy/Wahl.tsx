import { useId, useState } from "react";

/** Kästchen mit Erklärung, das dem Finger sofort folgt; scheitert das Speichern, springt es zurück */
export function Wahl({
  label,
  hinweis,
  an,
  gesperrt = false,
  onAendern,
}: {
  label: string;
  hinweis: string;
  an: boolean;
  gesperrt?: boolean;
  onAendern: (an: boolean) => Promise<unknown>;
}) {
  const id = useId();
  const [wunsch, setWunsch] = useState<boolean | null>(null);
  return (
    <div className="checkbox-hinted">
      <label className="checkbox">
        <input
          type="checkbox"
          checked={wunsch ?? an}
          disabled={gesperrt || wunsch !== null}
          aria-describedby={id}
          onChange={async (event) => {
            const neu = event.currentTarget.checked;
            setWunsch(neu);
            await onAendern(neu).finally(() => setWunsch(null));
          }}
        />
        {label}
      </label>
      <p id={id} className="field-hint">
        {hinweis}
      </p>
    </div>
  );
}
