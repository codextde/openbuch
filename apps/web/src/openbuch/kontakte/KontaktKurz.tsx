import type { KommunikationEintrag } from "@haben/core";
import { type ComponentProps, type ReactNode, useState } from "react";
import { ContactAddressFields } from "../../components/ContactAddressFields.tsx";
import { ContactBasics, ContactInvoices, ContactTax } from "../../components/ContactFormTeile.tsx";
import { Field } from "../../components/Field.tsx";
import { EinklappAbschnitt } from "../../components/firma/EinklappAbschnitt.tsx";

/** Die erste E-Mail-Adresse als einfaches Feld; weitere mit ihrem Zweck stehen im zugeklappten Abschnitt darunter */
function EmailKurz({ value, onChange }: { value: KommunikationEintrag[]; onChange: (liste: KommunikationEintrag[]) => void }) {
  const index = value.findIndex((e) => e.art === "email");
  const setzen = (wert: string) =>
    onChange(index < 0 ? [...value, { art: "email", zweck: "allgemein", wert }] : value.map((e, i) => (i === index ? { ...e, wert } : e)));
  return (
    <Field label="E-Mail">
      {(control) => (
        <input
          {...control}
          type="text"
          inputMode="email"
          value={value[index]?.wert ?? ""}
          placeholder="rechnung@kunde.de"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => setzen(e.target.value)}
        />
      )}
    </Field>
  );
}

/** Was beim schnellen Anlegen selten gebraucht wird, zugeklappt; `fehler` klappt es auf, damit die Meldung zu sehen ist */
function KontaktMehr({ fehler, children }: { fehler: boolean; children: ReactNode }) {
  const [offen, setOffen] = useState(false);
  return (
    <EinklappAbschnitt id="contact-mehr" ebene={2} titel="Rolle, Nummern und Sprache" offen={offen || fehler} onOffen={setOffen}>
      {children}
    </EinklappAbschnitt>
  );
}

/**
 * Die Abschnitte des Kontaktformulars. `kurz` im Dialog eines anderen Formulars (Rechnung, Beleg): zuerst Name, Anschrift und
 * E-Mail, die auf die Rechnung müssen, der Rest zugeklappt
 */
export function KontaktAbschnitte({
  kurz,
  grund,
  anschrift,
  steuer,
}: {
  kurz: boolean;
  grund: Omit<ComponentProps<typeof ContactBasics>, "teil">;
  anschrift: ComponentProps<typeof ContactAddressFields>;
  steuer: Omit<ComponentProps<typeof ContactTax>, "teil">;
}) {
  if (!kurz)
    return (
      <>
        <ContactBasics {...grund} />
        <ContactAddressFields {...anschrift} />
        <ContactTax {...steuer} />
        <ContactInvoices initial={grund.initial} />
      </>
    );
  return (
    <>
      <section className="form-section" aria-label="Name und E-Mail">
        <ContactBasics {...grund} teil="name" />
        <EmailKurz value={grund.kommunikation} onChange={grund.onKommunikation} />
      </section>
      <ContactAddressFields {...anschrift} kurz />
      <ContactTax {...steuer} teil="haupt" />
      <KontaktMehr fehler={Boolean(steuer.error("gln"))}>
        <ContactBasics {...grund} teil="rest" />
        <ContactTax {...steuer} teil="rest" />
        <ContactInvoices initial={grund.initial} />
      </KontaktMehr>
    </>
  );
}
