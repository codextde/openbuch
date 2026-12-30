import type postgres from "postgres";
import { kennungAus } from "../../openbuch/firmen/angaben.ts";
import { HAUPT_NR } from "./kontext.ts";

/*
 * Mit der zweiten Firma ziehen die Zugänge aus der Datenbank der ersten in die Zentrale: Konten mit Passwort, Passkeys,
 * zweitem Faktor und laufenden Sitzungen, dazu das Verzeichnis der Firmen. In der ersten bleiben die Personen mit Rolle und
 * Rechten, wie in jeder weiteren; ihre Anmeldedaten gibt es danach nur noch einmal.
 */

/** In dieser Reihenfolge, Fremdschlüssel zeigen nach oben */
const UMZUG = [
  "user",
  "account",
  "session",
  "passkey",
  "two_factor",
  "verification",
  "sso_roles",
  "openbuch_zweitadressen",
  "openbuch_konto_links",
  "openbuch_vertraute_browser",
  "password_reset_links",
] as const;

/** Bleiben in der ersten Firma: die Personen und, als Protokoll, die eingelösten Links */
const BLEIBT: readonly string[] = ["user", "password_reset_links"];

const AKTEUR = "system:firmen";

/**
 * Einmal und ganz: Die Zeile der ersten Firma im Verzeichnis entsteht in derselben Transaktion wie die Zugänge. `umschalten` läuft,
 * solange sie noch an beiden Stellen stehen: Eine laufende App liest danach aus der Zentrale, und niemand ist zwischendurch abgemeldet.
 */
export async function zugaengeAufteilen(haupt: postgres.Sql, zentrale: postgres.Sql, umschalten: () => Promise<void> = async () => undefined): Promise<void> {
  const [aufgeteilt] = await zentrale`select 1 from openbuch_firmen where nr = ${HAUPT_NR}`;
  await haupt.begin(async (alt) => {
    await alt`select set_config('haben.actor', ${AKTEUR}, true)`;
    if (!aufgeteilt) {
      // Eine Anmeldung oder ein neues Passwort wartet, bis der Umzug fertig ist
      await alt.unsafe(`lock table ${UMZUG.map((tabelle) => `"${tabelle}"`).join(", ")} in exclusive mode`);
      await zentrale.begin((neu) => umziehen(alt, neu));
      await umschalten();
    }
    await raeumen(alt);
  });
}

async function umziehen(alt: postgres.TransactionSql, neu: postgres.TransactionSql): Promise<void> {
  await neu`select set_config('haben.actor', ${AKTEUR}, true)`;
  // Weitere Inhaber gibt es sonst nur über eine Einladung; hier hatten sie ihre schon
  await neu`alter table "user" disable trigger user_weiterer_inhaber`;
  for (const tabelle of UMZUG) {
    const offen = tabelle === "password_reset_links" ? alt`where redeemed_at is null and revoked_at is null` : alt``;
    const [zeilen] = await alt<{ alle: string | null }[]>`select json_agg(t)::text as alle from ${alt(tabelle)} t ${offen}`;
    if (zeilen?.alle) await neu`insert into ${neu(tabelle)} select * from json_populate_recordset(null::${neu(tabelle)}, ${zeilen.alle}::text::json)`;
  }
  await neu`alter table "user" enable trigger user_weiterer_inhaber`;
  const [firma] = await alt<{ name: string | null; nav_color: string | null }[]>`select name, nav_color from company where id = 1`;
  const name = firma?.name?.trim() || "Erste Firma";
  const bestellt = await alt<{ kennung: string }[]>`select kennung from openbuch_firmen where nr <> ${HAUPT_NR}`;
  const wunsch = kennungAus(name);
  const kennung = bestellt.some((b) => b.kennung === wunsch) ? `${wunsch.slice(0, 38)}-1` : wunsch;
  await neu`insert into openbuch_firmen (nr, kennung, name, farbe, stand) values (${HAUPT_NR}, ${kennung}, ${name}, ${firma?.nav_color ?? null}, 'aktiv')`;
  const [auftraege] = await alt<{ alle: string | null }[]>`select json_agg(t)::text as alle from openbuch_firmen t where nr <> ${HAUPT_NR}`;
  if (auftraege?.alle) await neu`insert into openbuch_firmen select * from json_populate_recordset(null::openbuch_firmen, ${auftraege.alle}::text::json)`;
  await neu`insert into openbuch_firmen_zugaenge (user_id, firma) select id, ${HAUPT_NR} from "user"`;
  // Der Umzug ist keine Änderung am Zugang, also auch kein Sicherheitshinweis
  await neu`insert into openbuch_sicherheit_stand (id, bis_seq) select 1, coalesce(max(seq), 0) from audit_log
    on conflict (id) do update set bis_seq = excluded.bis_seq`;
}

async function raeumen(alt: postgres.TransactionSql): Promise<void> {
  const [rest] =
    await alt`select 1 from account union all select 1 from passkey union all select 1 from session union all select 1 from openbuch_firmen limit 1`;
  if (!rest) return;
  // „Nur mit Passkey“ hielte sonst die letzten zwei Passkeys hier fest; der Schalter gilt in der Zentrale weiter
  await alt`update "user" set password_login_disabled_at = null, two_factor_enabled = false where password_login_disabled_at is not null or two_factor_enabled`;
  await alt`update password_reset_links set revoked_at = now() where redeemed_at is null and revoked_at is null`;
  for (const tabelle of UMZUG.filter((t) => !BLEIBT.includes(t)).reverse()) await alt`delete from ${alt(tabelle)}`;
  await alt`delete from openbuch_firmen`;
}
