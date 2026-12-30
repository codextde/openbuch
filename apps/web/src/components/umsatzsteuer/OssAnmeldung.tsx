import {
  addDays,
  OSS_BEGINN,
  ossAbmeldefrist,
  ossQuartalNach,
  ossQuartalTage,
  ossQuartalVon,
  type OssRegistrierung,
  type OssWechsel,
  USTG_3F_AB,
} from "@haben/core";
import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState, type FormEvent } from "react";
import { formatDate } from "../../lib/format.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { removeOssAnmeldung, saveOssAnmeldung } from "../../server/functions/oss.ts";
import { DatumFeld } from "../DatumFeld.tsx";
import { Field } from "../Field.tsx";
import { NoticeBanner } from "../NoticeBanner.tsx";

/** Nächstes Quartalsende, zu dem sich die Teilnahme heute noch beenden lässt */
export function naechstesEnde(heute: string): string {
  const quartal = ossQuartalVon(heute);
  const { bis } = ossQuartalTage(quartal);
  return heute <= ossAbmeldefrist(addDays(bis, 1)) ? bis : ossQuartalTage(ossQuartalNach(quartal)).bis;
}

/** Was zur Abmeldung zum Ende dieses Quartals gehört */
export const abmeldungHinweis = (bis: string, heute: string): string => {
  const frist = ossAbmeldefrist(addDays(bis, 1));
  return heute <= frist
    ? `Melde dich beim BZSt spätestens am ${formatDate(frist)} ab, 15 Tage vor dem neuen Quartal.`
    : `Zum ${formatDate(bis)} ging die Abmeldung beim BZSt nur bis zum ${formatDate(frist)}.`;
};

/** Anmeldung zum One-Stop-Shop beim BZSt: Sie bestimmt die fälligen Erklärungen und seit 2027 auch, welche Steuer gilt */
export function OssAnmeldung({
  registrierungen,
  wechsel,
  heute,
  gesperrt,
}: {
  registrierungen: readonly (OssRegistrierung & { id: string })[];
  wechsel: readonly OssWechsel[];
  heute: string;
  gesperrt: boolean;
}) {
  const router = useRouter();
  const speichern = useServerFn(saveOssAnmeldung);
  const entfernen = useServerFn(removeOssAnmeldung);
  const { busy, notice, run } = useAction();
  const offen = registrierungen.find((r) => r.bis === null);
  const beginn = wechsel.findLast((w) => w.verfahren === "zielland")?.ab ?? ossQuartalTage(ossQuartalNach(ossQuartalVon(heute))).von;
  const [von, setVon] = useState(beginn);
  const [bis, setBis] = useState(naechstesEnde(heute));
  const tag = offen ? bis : von;
  const { form, error, check } = useSubmitCheck({
    tag: !tag ? "Wähle den Tag." : !offen && tag < OSS_BEGINN ? `Das Verfahren gibt es ab dem ${formatDate(OSS_BEGINN)}.` : null,
  });

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!check()) return;
    void run(async () => {
      await speichern({ data: offen ? { id: offen.id, von: offen.von, bis } : { von, bis: null } });
      await router.invalidate();
    }, "Gespeichert.");
  }

  const loeschen = (id: string) =>
    void run(async () => {
      await entfernen({ data: id });
      await router.invalidate();
    }, "Anmeldung entfernt.");

  return (
    <form ref={form} className="card" onSubmit={onSubmit} noValidate aria-labelledby="oss-anmeldung">
      <h2 id="oss-anmeldung">Anmeldung beim BZSt</h2>
      {registrierungen.length > 0 && (
        <ul className="stack" style={{ listStyle: "none", margin: 0, padding: 0, gap: 8 }}>
          {registrierungen.map((r, i) => (
            <li key={r.id} style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
              <span>{r.bis ? `${formatDate(r.von)} bis ${formatDate(r.bis)}` : `Angemeldet seit ${formatDate(r.von)}`}</span>
              {i === registrierungen.length - 1 && (
                <button type="button" className="btn" disabled={busy} onClick={() => loeschen(r.id)} aria-label="Anmeldung entfernen">
                  Entfernen
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {offen ? (
        <Field label="Teilnahme beendet zum" error={error("tag")} hint={bis ? abmeldungHinweis(bis, heute) : undefined} announceHint>
          {(control) => <DatumFeld {...control} value={bis} onChange={setBis} disabled={gesperrt} required />}
        </Field>
      ) : (
        <Field label="Angemeldet ab" error={error("tag")} hint="Der erste Tag der Teilnahme laut Bestätigung des BZSt.">
          {(control) => <DatumFeld {...control} value={von} onChange={setVon} disabled={gesperrt} required />}
        </Field>
      )}
      <p className="small muted" style={{ margin: 0 }}>
        Für jedes Quartal mit Anmeldung ist eine Erklärung fällig, auch ohne Umsätze. Ab dem {formatDate(USTG_3F_AB)} gilt außerdem, solange du angemeldet bist,
        für Ware und digitale Leistungen immer die Steuer des Ziellands, auch unter der Schwelle (§ 3f Satz 4 UStG).
      </p>
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy || gesperrt}>
          {offen ? "Ende eintragen" : "Anmeldung eintragen"}
        </button>
      </div>
      <NoticeBanner notice={notice} />
    </form>
  );
}
