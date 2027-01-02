import { useRouter } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { type FormEvent, useState } from "react";
import { ConfirmDialog } from "../../components/ConfirmDialog.tsx";
import { Field } from "../../components/Field.tsx";
import { NewTabLink } from "../../components/NewTabLink.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import { useAction } from "../../lib/use-action.ts";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import {
  type getKassenEinrichtung,
  legeFiskalyTseAnFn,
  pruefeFiskalyFn,
  pukNotiertFn,
  richteTseEinFn,
  verwirfTseFn,
} from "../../server/functions/ladenkasse-einrichten.ts";

export type Einrichtung = Awaited<ReturnType<typeof getKassenEinrichtung>>;
export type Tse = Einrichtung["tsen"][number];

/** fiskaly SIGN DE: Zugang eintragen, Umgebung bestätigen, TSE anlegen. Kein Anlegen ohne den Blick auf „Test“ oder „echt“ */
export function FiskalyEinrichten({ onFertig }: { onFertig?: () => void }) {
  const router = useRouter();
  const pruefe = useServerFn(pruefeFiskalyFn);
  const lege = useServerFn(legeFiskalyTseAnFn);
  const { busy, notice, run } = useAction();
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [name, setName] = useState("fiskaly");
  const [umgebung, setUmgebung] = useState<"test" | "echt" | null>(null);
  const pruefung = useSubmitCheck({
    apiKey: apiKey.trim() ? null : "Trag den API-Key ein.",
    apiSecret: apiSecret.trim() ? null : "Trag das API-Secret ein.",
    name: name.trim() ? null : "Gib der TSE einen Namen.",
  });
  const zugang = { apiKey, apiSecret };
  const absenden = (event: FormEvent) => {
    event.preventDefault();
    if (pruefung.check()) void run(async () => setUmgebung((await pruefe({ data: zugang })).umgebung));
  };
  const anlegen = async () => {
    const gefunden = umgebung!;
    setUmgebung(null);
    const fertig = await run(() => lege({ data: { ...zugang, name, umgebung: gefunden } }));
    // Auch nach einem Fehler: Eine begonnene TSE steht dann in der Liste und lässt sich fortsetzen
    await router.invalidate();
    if (fertig) onFertig?.();
  };
  return (
    <form ref={pruefung.form} className="stack" noValidate onSubmit={absenden} aria-label="TSE von fiskaly verbinden">
      <p style={{ margin: 0 }}>
        Leg im HUB von fiskaly unter „API Keys“ einen Schlüssel an, zum Ausprobieren im <NewTabLink href="https://test.hub.fiskaly.com">Test-HUB</NewTabLink>,
        zum Verkaufen im <NewTabLink href="https://hub.fiskaly.com">HUB für „Live“</NewTabLink>. fiskaly fragt dabei nach Gruppe und Einheit, etwa deiner Firma
        und deinem Laden, und zeigt das Secret nur einmal.
      </p>
      <fieldset className="fieldset-plain stack" disabled={busy}>
        <Field label="API-Key" error={pruefung.error("apiKey")}>
          {(feld) => <input {...feld} type="text" autoComplete="off" spellCheck={false} required value={apiKey} onChange={(e) => setApiKey(e.target.value)} />}
        </Field>
        <Field label="API-Secret" hint="OpenBuch speichert es verschlüsselt und zeigt es nicht wieder an." error={pruefung.error("apiSecret")}>
          {(feld) => <input {...feld} type="password" autoComplete="off" required value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} />}
        </Field>
        <Field label="Name der TSE" error={pruefung.error("name")}>
          {(feld) => <input {...feld} type="text" maxLength={60} required value={name} onChange={(e) => setName(e.target.value)} />}
        </Field>
      </fieldset>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="submit" className="btn btn-primary" disabled={busy}>
          {busy ? "Einen Moment, das kann eine Minute dauern …" : "Zugang prüfen"}
        </button>
      </div>
      <ConfirmDialog
        open={umgebung !== null}
        title={umgebung === "echt" ? "Echte TSE einrichten?" : "Test-TSE einrichten?"}
        confirmLabel={umgebung === "echt" ? "Echte TSE einrichten" : "Test-TSE einrichten"}
        facts={[{ label: "Umgebung bei fiskaly", value: umgebung === "echt" ? "Live" : "Test", strong: true }]}
        onClose={() => setUmgebung(null)}
        onConfirm={() => void anlegen()}
      >
        {umgebung === "echt" ? (
          <p>fiskaly legt jetzt eine TSE an, die dein Vertrag dort abrechnet. Sie lässt sich nicht löschen, nur außer Betrieb nehmen.</p>
        ) : (
          <p>Mit dieser TSE verkaufst du zur Probe. Die Belege tragen den Vermerk „TEST, kein Beleg“ und kommen nie in deine Bücher.</p>
        )}
      </ConfirmDialog>
    </form>
  );
}

/** Eine TSE, deren Einrichtung abbrach: Es geht dort weiter, wo sie steht */
export function TseFortsetzen({ tse }: { tse: Tse }) {
  const router = useRouter();
  const richte = useServerFn(richteTseEinFn);
  const verwirf = useServerFn(verwirfTseFn);
  const { busy, notice, run } = useAction();
  const [fragen, setFragen] = useState(false);
  const fertig = () => router.invalidate();
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        Die Einrichtung der TSE „{tse.name}“ ist noch nicht fertig. Mach weiter, OpenBuch nimmt dieselbe TSE und legt keine zweite an.
      </p>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setFragen(true)}>
          Verwerfen
        </button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => void run(() => richte({ data: tse.id }).then(fertig))}>
          {busy ? "Einen Moment …" : "Weiter einrichten"}
        </button>
      </div>
      <ConfirmDialog
        open={fragen}
        title={`TSE „${tse.name}“ verwerfen?`}
        confirmLabel="Verwerfen"
        danger
        onClose={() => setFragen(false)}
        onConfirm={() => {
          setFragen(false);
          void run(() => verwirf({ data: tse.id }).then(fertig));
        }}
      >
        <p>OpenBuch vergisst diese TSE und ihren Zugang. Beim Anbieter bleibt sie bestehen, dort schaltest du sie selbst ab.</p>
      </ConfirmDialog>
    </div>
  );
}

/** PINs und PUK stehen nur hier und nur, bis sie notiert sind: Wer sie hat, kann die TSE abschalten */
export function Geheimzahlen({ tse, geheim }: { tse: Tse; geheim: NonNullable<Tse["geheim"]> }) {
  const router = useRouter();
  const notiert = useServerFn(pukNotiertFn);
  const { busy, notice, run } = useAction();
  return (
    <div className="stack">
      <p style={{ margin: 0 }}>
        {tse.art === "epson"
          ? "Schreib die Nummern auf und leg sie zu deinen Unterlagen. Mit der Admin-PIN meldest du Kassen an und holst die Aufzeichnungen ab, OpenBuch fragt dann danach. Nach dem Tipp auf „Notiert“ löscht es Admin-PIN und PUK, niemand kann sie wiederherstellen."
          : "Schreib beide Nummern auf und leg sie zu deinen Verträgen. Du brauchst sie, wenn du die TSE ohne OpenBuch verwalten willst. Nach dem Tipp auf „Notiert“ zeigt OpenBuch sie nie wieder, die PUK löscht es ganz."}
      </p>
      <dl className="lk-angaben">
        {geheim.map(({ label, wert }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd className="mono">{wert}</dd>
          </div>
        ))}
      </dl>
      <NoticeBanner notice={notice} />
      <div className="actions">
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy}
          onClick={() => void run(() => notiert({ data: tse.id }).then(() => router.invalidate()))}
        >
          Notiert
        </button>
      </div>
    </div>
  );
}
