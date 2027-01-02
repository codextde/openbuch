import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { DatumFeld } from "../../components/DatumFeld.tsx";
import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { Optionsfelder } from "../../components/Optionsfelder.tsx";
import { Select } from "../../components/Select.tsx";
import { useHeute } from "../../lib/heute.ts";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { aendereKasseFn, legeKasseAnFn } from "../../server/functions/ladenkasse-einrichten.ts";
import { PinFeld, pinFehler } from "./PinFeld.tsx";
import type { Einrichtung, Tse } from "./TseEinrichten.tsx";

export type Kasse = Einrichtung["kassen"][number];

const umgebungText = (tse: Tse) => (tse.umgebung === "echt" ? tse.name : `${tse.name} (Test)`);

/** Eine Kasse anlegen oder ihre Angaben ändern. Name, Gerät und Fußzeile gelten auf Belegen ab dem nächsten Kassentag */
export function KasseFormular({
  tsen,
  kasse,
  onFertig,
  onAbbrechen,
}: {
  tsen: readonly Tse[];
  kasse?: Kasse;
  onFertig?: () => void;
  onAbbrechen?: () => void;
}) {
  const router = useRouter();
  const heute = useHeute();
  const lege = useServerFn(legeKasseAnFn);
  const aendere = useServerFn(aendereKasseFn);
  const { busy, notice, run } = useAction();
  const [tseId, setTseId] = useState(tsen[0]?.id ?? "");
  const [name, setName] = useState(kasse?.name ?? "");
  const [art, setArt] = useState<Kasse["art"]>(kasse?.art ?? "tablet");
  const [geraet, setGeraet] = useState(kasse?.geraet ?? "");
  const [angeschafftAm, setAngeschafftAm] = useState(kasse?.angeschafftAm ?? heute);
  const [kartenanbieter, setKartenanbieter] = useState(kasse?.kartenanbieter === "Karte" ? "" : (kasse?.kartenanbieter ?? ""));
  const [fusszeile, setFusszeile] = useState(kasse?.fusszeile ?? "");
  const [adminPin, setAdminPin] = useState("");
  const mitPin = !kasse && tsen.find((t) => t.id === tseId)?.art === "epson";
  const pruefung = useSubmitCheck({
    adminPin: mitPin ? pinFehler(adminPin) : null,
    name: name.trim() ? null : "Gib der Kasse einen Namen.",
    angeschafftAm: !angeschafftAm ? "Seit wann hast du diese Kasse?" : angeschafftAm > heute ? "Der Tag liegt in der Zukunft." : null,
  });
  const echt = !kasse && tsen.find((t) => t.id === tseId)?.umgebung === "echt";
  const absenden = async (event: FormEvent) => {
    event.preventDefault();
    if (!pruefung.check()) return;
    const felder = { name, art, geraet, angeschafftAm, kartenanbieter, fusszeile };
    const gespeichert = await run(() =>
      kasse ? aendere({ data: { id: kasse.id, ...felder } }) : lege({ data: { tseId, adminPin: mitPin ? adminPin : "", ...felder } }),
    );
    if (!gespeichert) return;
    await router.invalidate();
    onFertig?.();
  };
  return (
    <form ref={pruefung.form} className="stack" noValidate onSubmit={absenden} aria-label={kasse ? `${kasse.name} ändern` : "Kasse anlegen"}>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <Field label="Name der Kasse" hint="Steht auf dem Beleg, etwa „Ladentheke“." error={pruefung.error("name")}>
          {(feld) => <input {...feld} type="text" maxLength={50} required value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
        {!kasse && tsen.length > 1 && (
          <Field label="TSE">
            {(feld) => <Select {...feld} value={tseId} onChange={setTseId} options={tsen.map((t) => ({ value: t.id, label: umgebungText(t) }))} />}
          </Field>
        )}
        {mitPin && <PinFeld wert={adminPin} onChange={setAdminPin} error={pruefung.error("adminPin")} />}
        <Optionsfelder
          label="Womit kassierst du?"
          value={art}
          onChange={setArt}
          options={[
            { value: "tablet", label: "Tablet oder Telefon" },
            { value: "pc", label: "Computer" },
          ]}
        />
        <Field label="Gerät (optional)" hint="Etwa „iPad“. Steht als Bemerkung in der Mitteilung an das Finanzamt.">
          {(feld) => <input {...feld} type="text" maxLength={50} value={geraet} onChange={(e) => setGeraet(e.target.value)} />}
        </Field>
        <Field
          label="Kasse angeschafft am"
          hint="Der Tag, an dem du OpenBuch als Kasse für deinen Laden eingerichtet hast, nicht der Kauf des Geräts. Ab ihm läuft die Frist für die Meldung."
          error={pruefung.error("angeschafftAm")}
        >
          {(feld) => <DatumFeld {...feld} value={angeschafftAm} max={heute} onChange={setAngeschafftAm} required />}
        </Field>
        <Field label="Anbieter deines Kartengeräts (optional)" hint="Etwa SumUp. Unter diesem Namen stehen Kartenzahlungen auf dem Beleg und im Kassenbuch.">
          {(feld) => <input {...feld} type="text" maxLength={50} value={kartenanbieter} onChange={(e) => setKartenanbieter(e.target.value)} />}
        </Field>
        <Field label="Fußzeile auf dem Beleg (optional)" hint="Etwa deine Öffnungszeiten.">
          {(feld) => <input {...feld} type="text" maxLength={200} value={fusszeile} onChange={(e) => setFusszeile(e.target.value)} />}
        </Field>
      </fieldset>
      {echt && (
        <p className="banner banner-info">
          Damit ist die Kasse in Betrieb. Du meldest sie dann innerhalb eines Monats beim Finanzamt, die Angaben dafür legt OpenBuch bereit.
        </p>
      )}
      <NoticeBanner notice={notice} />
      <div className="actions">
        {onAbbrechen && (
          <button type="button" className="btn" disabled={busy} onClick={onAbbrechen}>
            Abbrechen
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Einen Moment …" : kasse ? "Speichern" : "Kasse anlegen"}
        </button>
      </div>
    </form>
  );
}
