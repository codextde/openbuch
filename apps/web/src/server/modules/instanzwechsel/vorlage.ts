import { eq } from "drizzle-orm";
import { schema, type Tx } from "../../db/index.ts";
import { geprueft } from "../../errors.ts";
import { today } from "../../today.ts";
import { artikelUebernehmen, belegtexteSchema, einheitenUebernehmen, gestaltungUebernehmen, textbausteineUebernehmen } from "../stammdaten/index.ts";
import { exportSettings } from "./export.ts";
import { type ProfilAusDatei, readSettingsZip, type SettingsFile } from "./lesen.ts";
import { zahlungsvorgabenUebernehmen } from "./zahlungsvorgaben.ts";
import { settingsZip } from "./zip.ts";

/*
 * Vorlage für eine weitere Firma: aus der Einstellungsdatei nur, was nicht der alten gehört. Gestaltung, Schriften, Layouts,
 * Texte, Zahlungsbedingungen, Einheiten und Artikel gehen mit; Kontakte, Logo, Briefpapier, Bankverbindung, Steuernummern,
 * Absender und Nummernkreise nicht.
 */

type Zeile = Record<string, unknown>;

export interface Vorlage {
  belegtexte: unknown;
  profile: ProfilAusDatei[];
  fonts: SettingsFile["fonts"];
  layouts: Zeile[];
  units: Zeile[];
  articles: Zeile[];
  textBlocks: Zeile[];
  preisart: unknown;
  zahlungsbedingungen: Zeile[];
  version: number;
}

const aktive = (zeilen: readonly Zeile[]): Zeile[] => zeilen.filter(({ archivedAt }) => !archivedAt);

/** Nur das Standardprofil: Weitere Marken gehören der alten Firma. Eine eigene Fußzeile nennt deren Angaben und fällt weg */
function gestaltung(profile: readonly ProfilAusDatei[]): ProfilAusDatei[] {
  return profile
    .filter(({ isDefault }) => isDefault === true)
    .map(({ id, name, isDefault, settings, belegtexte }) => ({
      id,
      name,
      isDefault,
      settings: { ...(settings as Zeile), footerCustom: false, footerColumns: null },
      belegtexte,
      logo: null,
      background: null,
    }));
}

/** Aus der gewählten Firma lesen; Prüfungen wie beim Einlesen einer Datei */
export async function vorlageLesen(): Promise<Vorlage> {
  const { datei, dateien } = await exportSettings();
  const alles = readSettingsZip(settingsZip(datei, dateien, new Date()));
  const profile = gestaltung(alles.letterheadProfiles);
  return {
    belegtexte: alles.company?.belegtexte ?? {},
    profile,
    fonts: alles.fonts,
    layouts: alles.layouts,
    units: aktive(alles.units),
    articles: aktive(alles.articles).map((artikel) => ({ ...artikel, sevdeskId: null, lexofficeId: null })),
    textBlocks: aktive(alles.textBlocks)
      .filter(({ contactId, letterheadProfileId }) => !contactId && (!letterheadProfileId || profile.some(({ id }) => id === letterheadProfileId)))
      .map((baustein) => ({ ...baustein, sevdeskId: null })),
    preisart: alles.preisart,
    zahlungsbedingungen: aktive(alles.zahlungsbedingungen),
    version: alles.version,
  };
}

/** In die gewählte, noch leere Firma schreiben; ihre Firmendaten bleiben */
export async function vorlageUebernehmen(tx: Tx, vorlage: Vorlage): Promise<void> {
  const profile = await gestaltungUebernehmen(tx, { profiles: vorlage.profile, logo: null, background: null, fonts: vorlage.fonts, layouts: vorlage.layouts });
  await einheitenUebernehmen(tx, vorlage.units);
  await artikelUebernehmen(tx, vorlage.articles);
  const { preisart, zahlungsbedingungen } = vorlage;
  await zahlungsvorgabenUebernehmen(tx, { preisart, zahlungsbedingungen, kontaktvorgaben: [], kundenmahnplaene: [] }, today());
  await textbausteineUebernehmen(tx, vorlage.textBlocks, vorlage.version, profile);
  const belegtexte = geprueft(belegtexteSchema, vorlage.belegtexte, "Belegtexte");
  await tx.update(schema.company).set({ belegtexte }).where(eq(schema.company.id, 1));
}
