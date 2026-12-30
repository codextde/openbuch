import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type FirmenAngaben, firmenAngabenSchema } from "../../../openbuch/firmen/angaben.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { openbuchFirmen as firmen } from "../../db/openbuch/firmen.ts";
import { gesamteUmgebung } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { zentraleName } from "../../firmen/ablage.ts";
import { passwortVorherNoetig } from "../../firmen/eigener-zugang.ts";
import { HAUPTFIRMA, inFirma, inZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
import { aenderungenAnhalten, aenderungenFreigeben } from "../../firmen/umzug.ts";
import { firmenNeuLaden } from "../../firmen/verzeichnis.ts";
import { offeneFirmen } from "../../firmen/zugang.ts";
import { ssoOnly } from "../../sso-policy.ts";
import { firmenFertigstellen } from "./fertigstellen.ts";

/*
 * Neue Firma: Der Auftrag steht im Verzeichnis, die Datenbank legt ein Kindprozess an (db/migrate.ts), sofern die Anmeldung der
 * App das darf, sonst der nächste Start des Containers mit der Eigentümerverbindung. Danach richtet fertigstellen.ts sie ein.
 */

export class FirmenError extends UserError {}

export async function firmaBestellen(userId: string, eingabe: FirmenAngaben): Promise<void> {
  const angaben = firmenAngabenSchema.parse(eingabe);
  if (ssoOnly()) throw new FirmenError("Mit Anmeldung nur über SSO läuft jede Firma als eigene Installation (docs/mehrere-firmen.md).");
  if (await passwortVorherNoetig(userId)) throw new FirmenError("Setz zuerst ein neues Passwort für deinen Zugang. Lade dafür die Seite neu.");
  if (angaben.vorlage !== null && mehrereFirmen()) {
    const vorlage = (await offeneFirmen(userId)).find(({ nr }) => nr === angaben.vorlage);
    if (vorlage?.role !== "inhaber") throw new FirmenError("Aus dieser Firma kannst du nichts übernehmen. Das geht nur als ihr Inhaber.");
  }
  const hindernis = await wasFehlt();
  if (hindernis) throw new FirmenError(hindernis);
  // Zieht die Zentrale gerade um, steht der Auftrag sonst in einer Tabelle, die niemand mehr liest
  if (!(await auftragEintragen(userId, angaben))) await auftragEintragen(userId, angaben);
  void firmenAnlegen();
}

/** false, wenn das Verzeichnis beim Warten auf die Sperre in die Zentrale gewechselt ist */
function auftragEintragen(userId: string, angaben: FirmenAngaben): Promise<boolean> {
  const vorher = mehrereFirmen();
  return inZentrale(() =>
    withActor(userId, async (tx) => {
      await tx.execute(sql`lock table openbuch_firmen in share row exclusive mode`);
      if (mehrereFirmen() !== vorher) return false;
      const da = await tx.select({ nr: firmen.nr, kennung: firmen.kennung }).from(firmen);
      if (da.some(({ kennung }) => kennung === angaben.kennung)) throw new FirmenError("Das Kürzel hat schon eine andere Firma.");
      const nr = Math.max(HAUPTFIRMA.nr, ...da.map((firma) => firma.nr)) + 1;
      const { kennung, name, farbe } = angaben;
      await tx.insert(firmen).values({ nr, kennung, name, farbe, angaben, angelegtVon: userId });
      return true;
    }),
  );
}

/**
 * Was vor dem Auftrag schon feststeht: Weitere Datenbanken ließen sich nie anlegen. Mit getrennten Rollen kennt die App die der
 * Migrationen nicht; fehlt dort das Recht, steht es nach dem nächsten Start am Auftrag.
 */
async function wasFehlt(): Promise<string | null> {
  if (zentraleName(gesamteUmgebung().DATABASE_URL) === null) return "Der Name der Datenbank ist zu lang für weitere Firmen, höchstens 50 Zeichen sind möglich.";
  if (process.env.HABEN_MIGRATION || (await darfAnlegen())) return null;
  const [rolle] = await inFirma(HAUPTFIRMA, () =>
    db.execute<{ name: string; besitzt: boolean }>(
      sql`select current_user as name, datdba = (select oid from pg_roles where rolname = current_user) as besitzt from pg_database where datname = current_database()`,
    ),
  );
  if (!rolle?.besitzt) return null;
  return `Die Anmeldung „${rolle.name}“ darf auf dem Datenbankserver keine Datenbanken anlegen. Gib ihr dort einmal das Recht: ALTER ROLE ${rolle.name} CREATEDB;`;
}

const LAUF = Symbol.for("openbuch.firmen.anlegen");
const NOCHMAL = Symbol.for("openbuch.firmen.nochmal");
/** Prozessweit: Im Build gibt es diese Datei für Seiten und Plugins je einmal */
const prozessweit = globalThis as { [LAUF]?: Promise<void>; [NOCHMAL]?: boolean };

/** Ob die App selbst Datenbanken anlegen darf. Mit getrennten Datenbankrollen darf das nur der Start des Containers */
export async function darfAnlegen(): Promise<boolean> {
  if (process.env.HABEN_MIGRATION) return false;
  const [rolle] = await inFirma(HAUPTFIRMA, () =>
    db.execute<{ darf: boolean }>(sql`select rolsuper or rolcreatedb as darf from pg_roles where rolname = current_user`),
  );
  return rolle?.darf === true;
}

export const legtAn = (): boolean => prozessweit[LAUF] !== undefined;

/** Offene Aufträge ausführen; kommt während eines Laufs einer dazu, folgt danach noch einer */
export function firmenAnlegen(): Promise<void> {
  prozessweit[NOCHMAL] = true;
  prozessweit[LAUF] ??= anlegenBisFertig().finally(() => {
    delete prozessweit[LAUF];
  });
  return prozessweit[LAUF];
}

async function anlegenBisFertig(): Promise<void> {
  prozessweit[NOCHMAL] = false;
  await anlegen().catch((error: unknown) => console.error("Neue Firma", error));
  if (prozessweit[NOCHMAL]) await anlegenBisFertig();
}

async function anlegen(): Promise<void> {
  if (await darfAnlegen()) {
    if (!(await datenbankenAnlegen())) await fehlerEintragen("Die Datenbank ließ sich nicht anlegen. Der Grund steht im Log von OpenBuch.");
  }
  await firmenNeuLaden();
  await firmenFertigstellen();
}

/** Der Kindprozess trägt den Grund je Firma selbst ein; das hier gilt, wenn er vorher scheitert */
const fehlerEintragen = (fehler: string) =>
  inZentrale(() =>
    db
      .update(firmen)
      .set({ fehler })
      .where(and(eq(firmen.stand, "bestellt"), isNull(firmen.fehler))),
  );

/** Wie der Start des Containers, aber nur für weitere Firmen. Auf „zentrale“ wechselt die App dorthin, bevor es die Zugänge in der ersten nicht mehr gibt */
function datenbankenAnlegen(): Promise<boolean> {
  const { DATABASE_URL_FILE: _app, MIGRATION_DATABASE_URL_FILE: _eigentuemer, ...umgebung } = process.env;
  const child = spawn(process.execPath, [resolve(process.cwd(), "src/server/db/migrate.ts")], {
    env: { ...umgebung, DATABASE_URL: gesamteUmgebung().DATABASE_URL, MIGRATION_DATABASE_URL: "", HABEN_MIGRATION: "firmen" },
    stdio: ["ignore", "inherit", "inherit", "ipc"],
  });
  const auftraege = new Map([
    ["anhalten", aenderungenAnhalten],
    ["zentrale", () => firmenNeuLaden().then(aenderungenFreigeben)],
  ]);
  child.on("message", (nachricht) => {
    auftraege
      .get(String(nachricht))?.()
      .then(
        () => child.send("weiter"),
        (error: unknown) => {
          console.error("Zentrale", error);
          child.kill();
        },
      );
  });
  return new Promise<boolean>((fertig) => {
    child.once("error", (error) => {
      console.error("Neue Firma", error);
      fertig(false);
    });
    child.once("exit", (code) => fertig(code === 0));
  }).finally(aenderungenFreigeben);
}

/** Neustart des Containers nur dort, wo ihn danach etwas wieder startet (compose.yml setzt OPENBUCH_NEUSTART) */
export const kannNeuStarten = (): boolean => process.env.OPENBUCH_NEUSTART === "true";

export function neuStarten(): void {
  if (!kannNeuStarten()) throw new FirmenError("Starte OpenBuch auf dem Server neu.");
  // Erst die Antwort, dann das geordnete Herunterfahren
  setTimeout(() => process.kill(process.pid, "SIGTERM"), 500);
}
