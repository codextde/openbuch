import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Select } from "../../components/Select.tsx";
import type { Abruftakt } from "../../lib/abruftakt.ts";
import { useAction } from "../../lib/use-action.ts";
import { holeAbruftakt, setzeAbruftakt } from "../../server/functions/bank-abruftakt.ts";

const OPTIONEN = [
  { value: "1", label: "Einmal am Tag" },
  { value: "2", label: "Zweimal am Tag" },
  { value: "4", label: "Viermal am Tag" },
];

/** Unter den Bankverbindungen: wie oft OpenBuch sie von selbst abruft */
export function AbrufTakt() {
  const hole = useServerFn(holeAbruftakt);
  const setze = useServerFn(setzeAbruftakt);
  const { busy, notice, run } = useAction();
  const [jeTag, setJeTag] = useState<Abruftakt | null>(null);
  // Ohne den Takt bleibt nur dieses Feld weg, die Verbindungen gehen trotzdem
  useEffect(
    () =>
      void hole().then(
        (stand) => setJeTag(stand.jeTag),
        () => null,
      ),
    [hole],
  );
  if (jeTag === null) return null;
  const waehle = (wert: string) =>
    void run(async () => {
      const gespeichert = await setze({ data: { jeTag: Number(wert) as Abruftakt } });
      setJeTag(gespeichert.jeTag);
    }, "Gespeichert.");
  return (
    <section className="card abruf-takt" aria-label="Von selbst abrufen">
      <Field
        label="Von selbst abrufen"
        hint="Öfter als viermal am Tag geben Banken Umsätze ohne dich nicht heraus. Verlangt eine Bank eine TAN, wartet sie auf dich."
      >
        {(control) => <Select {...control} value={String(jeTag)} options={OPTIONEN} disabled={busy} onChange={waehle} />}
      </Field>
      <NoticeBanner notice={notice} />
    </section>
  );
}
