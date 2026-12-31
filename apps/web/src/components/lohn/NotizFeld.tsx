import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import type { useAction } from "../../lib/use-action.ts";
import { saveNotizFn } from "../../server/functions/lohn.ts";
import { Field } from "../Field.tsx";
import { EinklappAbschnitt } from "../firma/EinklappAbschnitt.tsx";

const MAX = 250;

/** Notiz an die Person, die auf der Entgeltabrechnung dieses Monats steht */
export function NotizFeld({ payslipId, notiz, aktion }: { payslipId: string; notiz: string; aktion: ReturnType<typeof useAction> }) {
  const router = useRouter();
  const speichern = useServerFn(saveNotizFn);
  const { busy, run } = aktion;
  const [text, setText] = useState(notiz);
  const [offen, setOffen] = useState(notiz !== "");
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    void run(
      async () => {
        await speichern({ data: { payslipId, text } });
        await router.invalidate();
      },
      text.trim() ? "Notiz gespeichert." : "Notiz entfernt.",
    );
  };
  return (
    <EinklappAbschnitt id={`notiz-${payslipId}`} titel="Notiz auf der Abrechnung" ebene={4} offen={offen} onOffen={setOffen}>
      <form noValidate onSubmit={absenden} className="stack" style={{ gap: 8 }}>
        <Field label="Notiz" hint={`Steht unter dem Auszahlungsbetrag, für die Person zu lesen. Noch ${MAX - text.length} Zeichen.`}>
          {(control) => <textarea {...control} rows={2} maxLength={MAX} value={text} onChange={(e) => setText(e.target.value)} />}
        </Field>
        <div className="actions">
          <button type="submit" className="btn btn-sm" disabled={busy || text.trim() === notiz}>
            Notiz speichern
          </button>
        </div>
      </form>
    </EinklappAbschnitt>
  );
}
