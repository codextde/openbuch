import { spawn } from "node:child_process";
import { resolve } from "node:path";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type FirmenAngaben, firmenAngabenSchema } from "../../../openbuch/firmen/angaben.ts";
import { withActor } from "../../db/actor.ts";
import { db } from "../../db/index.ts";
import { openbuchFirmen as firmen } from "../../db/openbuch/firmen.ts";
import { gesamteUmgebung } from "../../env.ts";
import { UserError } from "../../errors.ts";
import { HAUPTFIRMA, inFirma, inZentrale, mehrereFirmen } from "../../firmen/kontext.ts";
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
  if (angaben.vorlage !== null && mehrereFirmen()) {
    const vorlage = (await offeneFirmen(userId)).find(({ nr }) => nr === angaben.vorlage);
    if (vorlage?.role !== "inhaber") throw new FirmenError("Aus dieser Firma kannst du nichts übernehmen. Das geht nur als ihr Inhaber.");
  }
  await inZentrale(() =>
    withActor(userId, async (tx) => {
      await tx.execute(sql`lock table openbuch_firmen in share row exclusive mode`);
      const da = await tx.select({ nr: firmen.nr, kennung: firmen.kennung }).from(firmen);
      if (da.some(({ kennung }) => kennung === angaben.kennung)) throw new FirmenError("Das Kürzel hat schon eine andere Firma.");
      const nr = Math.max(HAUPTFIRMA.nr, ...da.map((firma) => firma.nr)) + 1;
      const { kennung, name, farbe } = angaben;
      await tx.insert(firmen).values({ nr, kennung, name, farbe, angaben, angelegtVon: userId });
    }),
  );
  void firmenAnlegen();
}

const LAUF = Symbol.for("openbuch.firmen.anlegen");
/** Prozessweit: Im Build gibt es diese Datei für Seiten und Plugins je einmal */
const prozessweit = globalThis as { [LAUF]?: Promise<void> };

/** Ob die App selbst Datenbanken anlegen darf. Mit getrennten Datenbankrollen darf das nur der Start des Containers */
export async function darfAnlegen(): Promise<boolean> {
  if (process.env.HABEN_MIGRATION) return false;
  const [rolle] = await inFirma(HAUPTFIRMA, () =>
    db.execute<{ darf: boolean }>(sql`select rolsuper or rolcreatedb as darf from pg_roles where rolname = current_user`),
  );
  return rolle?.darf === true;
}

export const legtAn = (): boolean => prozessweit[LAUF] !== undefined;

/** Offene Aufträge ausführen; ein zweiter Aufruf wartet auf den laufenden */
export function firmenAnlegen(): Promise<void> {
  prozessweit[LAUF] ??= anlegen()
    .catch((error: unknown) => console.error("Neue Firma", error))
    .finally(() => {
      delete prozessweit[LAUF];
    });
  return prozessweit[LAUF];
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
  child.on("message", (nachricht) => {
    if (nachricht !== "zentrale") return;
    firmenNeuLaden().then(
      () => child.send("weiter"),
      (error: unknown) => {
        console.error("Zentrale", error);
        child.kill();
      },
    );
  });
  return new Promise((fertig) => {
    child.once("error", (error) => {
      console.error("Neue Firma", error);
      fertig(false);
    });
    child.once("exit", (code) => fertig(code === 0));
  });
}

/** Neustart des Containers nur dort, wo ihn danach etwas wieder startet (compose.yml setzt OPENBUCH_NEUSTART) */
export const kannNeuStarten = (): boolean => process.env.OPENBUCH_NEUSTART === "true";

export function neuStarten(): void {
  if (!kannNeuStarten()) throw new FirmenError("Starte OpenBuch auf dem Server neu.");
  // Erst die Antwort, dann das geordnete Herunterfahren
  setTimeout(() => process.kill(process.pid, "SIGTERM"), 500);
}
