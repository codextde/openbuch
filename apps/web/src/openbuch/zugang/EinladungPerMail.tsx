import { Field } from "../../components/Field.tsx";
import { NoticeBanner } from "../../components/NoticeBanner.tsx";
import type { EinladbareRolle } from "../../lib/rollen.ts";

/** Vorschlag für die E-Mail; der Link und seine Frist folgen darunter von selbst */
const vorschlag = (role: EinladbareRolle, name: string): string =>
  role === "steuerberatung"
    ? `Guten Tag,\n\nich möchte Ihnen Zugang zu unserer Buchhaltung in OpenBuch geben. Über den Link unten legen Sie ihn mit eigenem Passwort oder Passkey an.\n\nViele Grüße\n${name}`
    : `Hallo,\n\nich lade dich zu OpenBuch ein, dem Programm für unsere Rechnungen und Belege. Über den Link unten legst du deinen eigenen Zugang an.\n\nViele Grüße\n${name}`;

/** Adresse am Einladungsformular; ohne E-Mail-Versand fehlt sie */
export function EinladungPerMail({ email, onEmail }: { email: string; onEmail: (email: string) => void }) {
  return (
    <Field label="E-Mail (optional)" hint="Ohne Adresse bekommst du nur den Link zum Kopieren.">
      {(control) => <input {...control} name="email" type="email" maxLength={200} value={email} onChange={(event) => onEmail(event.target.value)} />}
    </Field>
  );
}

/** Text der E-Mail am Ende des Formulars, sobald eine Adresse dasteht */
export function EinladungsText({ role, name }: { role: EinladbareRolle; name: string }) {
  return (
    <Field label="Nachricht" hint="Der Link steht darunter." style={{ gridColumn: "1 / -1" }}>
      {(control) => <textarea {...control} key={role} name="nachricht" rows={7} maxLength={2000} defaultValue={vorschlag(role, name)} />}
    </Field>
  );
}

/** Ob die E-Mail hinausging; der Link daneben gilt in jedem Fall */
export function VersandErgebnis({ gesendetAn, fehler }: { gesendetAn: string | null; fehler: string | null }) {
  if (gesendetAn) return <NoticeBanner notice={{ tone: "ok", text: `Einladung an ${gesendetAn} gesendet.` }} />;
  if (fehler) return <NoticeBanner notice={{ tone: "danger", text: `Die E-Mail ging nicht hinaus: ${fehler} Schick den Link selbst.` }} />;
  return null;
}
