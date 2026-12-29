import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { useAction } from "../../lib/use-action.ts";
import { type getOnlineZahlung, saveOnlineZahlung } from "../../server/functions/online-zahlung.ts";
import { NoticeBanner } from "../NoticeBanner.tsx";

export type OnlineZahlungDaten = Awaited<ReturnType<typeof getOnlineZahlung>>;

/** Vorgaben für alle Rechnungen; ein Haken speichert sofort */
export function VorgabenCard({ daten: { settings: gespeichert, https } }: { daten: OnlineZahlungDaten }) {
  const router = useRouter();
  const [settings, setSettings] = useState(gespeichert);
  const save = useServerFn(saveOnlineZahlung);
  const { busy, notice, run } = useAction();
  const setze = (neu: Partial<typeof settings>) => {
    setSettings({ ...settings, ...neu });
    return run(async () => {
      try {
        await save({ data: { ...settings, ...neu } });
      } catch (error) {
        setSettings(settings);
        throw error;
      }
      await router.invalidate();
    }, "Gespeichert.");
  };
  return (
    <section className="card" aria-labelledby="online-vorgaben">
      <h2 id="online-vorgaben">Rechnungen</h2>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.byDefault}
            disabled={busy}
            aria-describedby="online-vorgabe-hint"
            onChange={(e) => void setze({ byDefault: e.target.checked })}
          />
          Rechnungen online bezahlen lassen
        </label>
        <span id="online-vorgabe-hint" className="field-hint">
          Gilt für alle, an denen du nichts anderes wählst. Der Kunde zahlt, was offen ist: ab 0,50 €, in der Frist mit Skonto, bei Raten die fällige Rate.
        </span>
      </div>
      <div className="checkbox-hinted">
        <label className="checkbox">
          <input
            type="checkbox"
            checked={settings.printCode}
            disabled={busy || !(https || settings.printCode)}
            aria-describedby="online-code-hint"
            onChange={(e) => void setze({ printCode: e.target.checked })}
          />
          QR-Code zum Bezahlen auf neue Rechnungen drucken
        </label>
        <span id="online-code-hint" className="field-hint">
          {https
            ? "Er steht neben dem GiroCode, anstelle eines Zahlungslinks aus den Firmendaten, und gilt mindestens ein Jahr."
            : "Dafür braucht das Kundenportal eine Adresse mit https://."}
        </span>
      </div>
      <NoticeBanner notice={notice} />
    </section>
  );
}
