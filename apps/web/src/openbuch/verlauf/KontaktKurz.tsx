import { Icon } from "../../components/Icon.tsx";
import { type adressmail as adressmailText, mailtoLink } from "../postfach/adressmail.ts";

interface Person {
  name: string;
  email: string;
  telefon: string;
  isDefault: boolean;
  deactivatedAt: Date | string | null;
}

interface KontaktKurzProps {
  kontakt: { telefon: string; email: string; strasse: string; plz: string; ort: string };
  personen: readonly Person[];
  /** Mail mit der Adresse für Rechnungen, nur beim Lieferanten */
  adressmail: ReturnType<typeof adressmailText> | null;
}

/** Zeile unter dem Namen: anrufen, schreiben, wer dort zuständig ist und wo es liegt. Geändert wird unten in den Angaben */
export function KontaktKurz({ kontakt: { telefon, email, strasse, plz, ort }, personen, adressmail }: KontaktKurzProps) {
  const anschrift = [strasse, `${plz} ${ort}`.trim()].filter(Boolean).join(", ");
  const aktive = personen.filter((p) => p.deactivatedAt === null);
  const person = aktive.find((p) => p.isDefault) ?? (aktive.length === 1 ? aktive[0] : undefined);
  return (
    <ul className="kontakt-kurz" aria-label="Erreichen">
      {telefon && <Anruf nummer={telefon} />}
      {email && <Mail adresse={email} />}
      {person && (
        <li>
          <Icon name="contacts" size={16} />
          <span>{person.name}</span>
          {person.telefon && person.telefon !== telefon && <a href={`tel:${person.telefon.replace(/[^\d+]/g, "")}`}>{person.telefon}</a>}
          {person.email && person.email !== email && <a href={`mailto:${person.email}`}>{person.email}</a>}
        </li>
      )}
      {adressmail && email && (
        <li>
          <Icon name="receipt" size={16} />
          <a href={mailtoLink(email, adressmail)}>Adresse für Rechnungen mitteilen</a>
        </li>
      )}
      {anschrift && (
        <li>
          <Icon name="company" size={16} />
          {anschrift}
        </li>
      )}
      <li>
        <a href="#angaben">Angaben ändern</a>
      </li>
    </ul>
  );
}

const Anruf = ({ nummer }: { nummer: string }) => (
  <li>
    <Icon name="phone" size={16} />
    <a href={`tel:${nummer.replace(/[^\d+]/g, "")}`}>{nummer}</a>
  </li>
);

const Mail = ({ adresse }: { adresse: string }) => (
  <li>
    <Icon name="mail" size={16} />
    <a href={`mailto:${adresse}`}>{adresse}</a>
  </li>
);
