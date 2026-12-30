import {
  addDays,
  EU_SCHWELLE,
  type EuSchwellenStand,
  formatEuro,
  kalenderjahr,
  OSS_BEGINN,
  type OssEintrag,
  ossFrist,
  ossQuartalTage,
  type OssRegistrierung,
  ossRegistriertAm,
  ossSchwelleNorm,
  ossWechselAm,
  USTG_3F_AB,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { removeOssWechsel, saveOssWechsel } from "../../server/functions/oss.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";
import { Select } from "../Select.tsx";
import { abmeldungHinweis } from "./OssAnmeldung.tsx";

type Wahl = "schwelle" | "verzicht" | "inland";

const WAHL: { value: Wahl; label: string; description: string }[] = [
  {
    value: "schwelle",
    label: "Steuer des Ziellands, Schwelle überschritten",
    description: "Ab der Leistung, mit der du über 10.000 € kommst, und im ganzen Folgejahr.",
  },
  { value: "verzicht", label: "Steuer des Ziellands, freiwillig", description: "Du verzichtest auf die Schwelle; das bindet dich zwei Kalenderjahre." },
  { value: "inland", label: "Wieder deutsche Umsatzsteuer", description: "Zum 1. Januar, wenn du im Vorjahr unter der Schwelle geblieben bist." },
];

const VERFAHREN = (w: OssEintrag) =>
  w.verfahren === "inland"
    ? "deutsche Umsatzsteuer"
    : `Steuer des Ziellands, ${w.grund === "verzicht" ? "auf die Schwelle verzichtet" : "Schwelle überschritten"}`;

const jahresbeginn = (jahr: number) => ossQuartalTage({ jahr, quartal: 1 }).von;

/** Ab wann welche Steuer gilt; OpenBuch schlägt den Tag der Rechnung vor, mit der die Schwelle überschritten ist */
export function OssEinstellung({
  eintraege,
  registrierungen,
  heute,
  schwelle,
  gesperrt,
}: {
  eintraege: readonly OssEintrag[];
  registrierungen: readonly OssRegistrierung[];
  heute: string;
  schwelle: EuSchwellenStand;
  gesperrt: boolean;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveOssWechsel);
  const entfernen = useServerFn(removeOssWechsel);
  const { busy, notice, run } = useAction();
  const zielland = ossWechselAm(eintraege, "9999-12-31")?.verfahren === "zielland";
  const vorschlag = schwelle.ueberschreitend?.leistungstag ?? (schwelle.stufe === "vorjahr" ? jahresbeginn(schwelle.jahr) : heute);
  const [wahl, setWahl] = useState<Wahl>(zielland ? "inland" : schwelle.stufe === "darunter" || schwelle.stufe === "keine" ? "verzicht" : "schwelle");
  const [ab, setAb] = useState(zielland ? jahresbeginn(kalenderjahr(heute) + 1) : vorschlag);
  const { form, error, check } = useSubmitCheck({
    ab: !ab ? "Wähle den ersten Tag." : ab < OSS_BEGINN ? `Das Verfahren gibt es ab dem ${formatDate(OSS_BEGINN)}.` : null,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: wahl === "inland" ? { ab, verfahren: "inland", grund: null } : { ab, verfahren: "zielland", grund: wahl } });
      await router.invalidate();
    }, "Gespeichert.");
  }

  const zurueck = (tag: string) =>
    void run(async () => {
      await entfernen({ data: tag });
      await router.invalidate();
    }, "Eintrag entfernt.");

  return (
    <form ref={form} className="card" onSubmit={onSubmit} noValidate aria-labelledby="oss-einstellung">
      <h2 id="oss-einstellung">Welche Steuer gilt</h2>
      {eintraege.length > 0 && (
        <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 8 }}>
          {eintraege.map((w, i) => (
            <li key={w.ab} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <span>
                Ab {formatDate(w.ab)}: {VERFAHREN(w)}
              </span>
              {i === eintraege.length - 1 && (
                <button type="button" className="btn" disabled={busy} onClick={() => zurueck(w.ab)}>
                  Entfernen
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Field label="Neu eintragen">
        {(control) => <Select {...control} name="verfahren" value={wahl} options={WAHL} disabled={gesperrt} onChange={(value) => setWahl(value as Wahl)} />}
      </Field>
      <Field label="Gilt für Leistungen ab" error={error("ab")} hint={anmeldung(wahl, ab, heute, ossRegistriertAm(registrierungen, ab))} announceHint>
        {(control) => <DatumFeld {...control} value={ab} onChange={setAb} disabled={gesperrt} required />}
      </Field>
      <p className="small muted" style={{ margin: 0 }}>
        Die Einstellung gilt für Ware und digitale Leistungen in allen EU-Ländern gleich ({ossSchwelleNorm(ab || heute)}, Schwelle {formatEuro(EU_SCHWELLE)}).
        Festgeschriebene Rechnungen bleiben, wie sie sind.
      </p>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy || gesperrt}>
          Speichern
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}

/** Bis wann die Teilnahme beim BZSt angezeigt oder widerrufen sein muss (§ 18j Abs. 1 UStG) */
function anmeldung(wahl: Wahl, ab: string, heute: string, angemeldet: boolean): string | undefined {
  if (!ab) return undefined;
  if (wahl === "inland") {
    if (!angemeldet) return undefined;
    return `${abmeldungHinweis(addDays(ab, -1), heute)} ${ab >= USTG_3F_AB ? "Trag dann zuerst unten das Ende der Anmeldung ein: Bis dahin gilt die Steuer des Ziellands." : "Trag das Ende der Anmeldung unten ein."}`;
  }
  if (angemeldet) return undefined;
  const frist = ossFrist(ab);
  if (wahl === "verzicht" && ab.slice(5) !== "01-01" && ab > heute)
    return `Melde dich beim BZSt vor Beginn des Quartals an; ab der ersten Leistung gilt es nur bei Anzeige bis zum ${formatDate(frist)}.`;
  return heute <= frist
    ? `Melde dich beim BZSt bis zum ${formatDate(frist)} an, dann gilt der One-Stop-Shop schon ab diesem Tag.`
    : `Die Anmeldung ab diesem Tag war bis zum ${formatDate(frist)} möglich. Danach gilt sie ab dem nächsten Quartal; bis dahin meldest du im Land des Kunden.`;
}
