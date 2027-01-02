import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Field } from "../../components/Field.tsx";
import { useSubmitCheck } from "../../lib/use-submit-check.ts";
import { aendereTseZugangFn } from "../../server/functions/ladenkasse-einrichten.ts";
import { Kurzformular } from "./Kurzformular.tsx";
import type { Tse } from "./TseEinrichten.tsx";

type Drucker = NonNullable<Tse["drucker"]>;

const Geheim = ({
  label,
  hint,
  wert,
  onChange,
  error,
}: {
  label: string;
  hint?: string;
  wert: string;
  onChange: (wert: string) => void;
  error: string | undefined;
}) => (
  <Field label={label} hint={hint} error={error}>
    {(feld) => <input {...feld} type="password" autoComplete="off" maxLength={200} required value={wert} onChange={(event) => onChange(event.target.value)} />}
  </Field>
);

/** Neuer Zugang zu derselben TSE, etwa nach einem neuen API-Key oder wenn der Drucker eine andere Adresse hat */
export function TseZugang({ tse, onClose }: { tse: Tse; onClose: () => void }) {
  return tse.drucker ? <ImDrucker tse={tse} drucker={tse.drucker} onClose={onClose} /> : <BeiFiskaly tse={tse} onClose={onClose} />;
}

const Erklaerung = () => (
  <p style={{ margin: 0 }}>Gespeichert wird der Zugang erst, wenn dieselbe TSE damit für deine Kassen signiert hat. Eine andere TSE richtest du neu ein.</p>
);

function BeiFiskaly({ tse, onClose }: { tse: Tse; onClose: () => void }) {
  const aendere = useServerFn(aendereTseZugangFn);
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const pruefung = useSubmitCheck({ apiKey: apiKey.trim() ? null : "Trag den API-Key ein.", apiSecret: apiSecret.trim() ? null : "Trag das API-Secret ein." });
  return (
    <Kurzformular
      titel={`Zugang zu ${tse.name} ändern`}
      aktion="Prüfen und speichern"
      arbeit={() => aendere({ data: { id: tse.id, neu: { apiKey, apiSecret } } })}
      pruefe={pruefung.check}
      onClose={onClose}
    >
      <Erklaerung />
      <Geheim label="Neuer API-Key" wert={apiKey} onChange={setApiKey} error={pruefung.error("apiKey")} />
      <Geheim label="Neues API-Secret" wert={apiSecret} onChange={setApiSecret} error={pruefung.error("apiSecret")} />
    </Kurzformular>
  );
}

function ImDrucker({ tse, drucker, onClose }: { tse: Tse; drucker: Drucker; onClose: () => void }) {
  const aendere = useServerFn(aendereTseZugangFn);
  const [host, setHost] = useState(drucker.host);
  const [port, setPort] = useState(String(drucker.port));
  const [pin, setPin] = useState("");
  const nummer = Number(port);
  const pruefung = useSubmitCheck({
    host: host.trim() ? null : "Trag die Adresse des Druckers ein.",
    port: Number.isInteger(nummer) && nummer > 0 && nummer < 65_536 ? null : "Trag eine Zahl ein, ab Werk 8009.",
    pin: /^\d{5}$/.test(pin.trim()) ? null : "Die PIN für die Uhr hat fünf Ziffern.",
  });
  return (
    <Kurzformular
      titel={`Zugang zu ${tse.name} ändern`}
      aktion="Prüfen und speichern"
      arbeit={() => aendere({ data: { id: tse.id, neu: { host, port: nummer, geraet: drucker.geraet, timeAdminPin: pin } } })}
      pruefe={pruefung.check}
      onClose={onClose}
    >
      <Erklaerung />
      <Field label="Adresse des Druckers" error={pruefung.error("host")}>
        {(feld) => (
          <input {...feld} type="text" autoComplete="off" spellCheck={false} required value={host} onChange={(event) => setHost(event.target.value)} />
        )}
      </Field>
      <Field label="Port" error={pruefung.error("port")}>
        {(feld) => (
          <input {...feld} type="text" inputMode="numeric" autoComplete="off" required value={port} onChange={(event) => setPort(event.target.value)} />
        )}
      </Field>
      <Geheim
        label="PIN für die Uhr (TimeAdmin)"
        hint="Nach drei falschen Eingaben sperrt sich die TSE."
        wert={pin}
        onChange={setPin}
        error={pruefung.error("pin")}
      />
    </Kurzformular>
  );
}
