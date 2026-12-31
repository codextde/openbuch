import { kleinunternehmerFuerLeistungstag, ossGiltAm, steuerland } from "@haben/core";
import type { ShopBestellung } from "@haben/import";
import { and, asc, eq } from "drizzle-orm";
import { db, schema } from "../../db/index.ts";
import { shopDaten, shopVorgaenge } from "../../db/openbuch/shops.ts";
import { today } from "../../today.ts";
import { periodReported } from "../buchhaltung/index.ts";
import { deleteDraft, type UmsatzStand } from "../rechnungen/index.ts";
import { kleinunternehmerStand, ladeOssWechsel } from "../stammdaten/index.ts";
import { hinweisNachBuchen, VOR_START } from "./aufnehmen.ts";
import { einordnen, leistungsort, leistungVon, type Steuerlage, type Urteil } from "./einordnung.ts";
import { erstattungBuchen } from "./erstattung.ts";
import { rechnungDerBestellung, rechnungZurBestellung } from "./rechnung.ts";
import { sammelbelegBuchen, type Tagesgruppe, type Tagesposten } from "./sammelbeleg.ts";
import {
  ganzErstattet,
  GEMELDET,
  gescheitert,
  klaeren,
  leistungstag,
  nichtGanzErstattet,
  nurEigenerEntwurf,
  type OffenerVorgang,
  setzen,
  type Shop,
  SHOP_ACTOR,
  type Vorgang,
  VorgangProblem,
  type Weiter,
} from "./vorgang.ts";

/*
 * Macht aus aufgenommenen Vorgängen Belege. Was OpenBuch nicht sicher einordnen kann, bucht es nicht: Es steht mit dem Grund unter
 * „Zu klären“, die übrigen laufen weiter.
 */

export const WARTET_VERSAND = "Wartet auf den Versand.";
export const WARTET_TAG = "Kommt mit dem Sammelbeleg, sobald der Tag vorbei ist.";
export const WARTET_ZAHLUNG = "Wird mit der Zahlung auf dem Verrechnungskonto gebucht.";

async function lageAm(shop: Shop, tag: string): Promise<Steuerlage> {
  const [stand, wechsel] = [await kleinunternehmerStand(db), await ladeOssWechsel(db)];
  return { leistung: shop.leistung, kleinunternehmer: kleinunternehmerFuerLeistungstag(stand, tag), zielland: ossGiltAm(wechsel, tag), tag };
}

type Einordnung = Extract<Urteil, { ok: true }>;

/** Wie die Bestellung gebucht wird: als eigene Rechnung, mit dem Sammelbeleg des Tages oder direkt mit der Zahlung */
export function weg(belegart: Shop["belegart"], b: ShopBestellung, { behandlung, steuerangaben }: Einordnung): "rechnung" | "sammel" | "zahlung" | "von_hand" {
  if (belegart === "rechnung") return "rechnung";
  const einfach = behandlung === "regulaer" || behandlung === "kleinunternehmer";
  if (belegart === "sammel") return einfach && !steuerangaben && !b.rechnung.firma && !b.ustId ? "sammel" : "rechnung";
  if (einfach) return "sammel";
  return behandlung.startsWith("oss_") ? "zahlung" : "von_hand";
}

type Tagesbestellung = Tagesposten & Pick<Tagesgruppe, "tag" | "behandlung" | "euLand">;
type Schritt = { art: "rechnung"; urteil: Einordnung; tag: string } | { art: "sammel"; posten: Tagesbestellung } | { art: "warten"; grund: string };

/** Was mit der Bestellung heute geschieht; schreibt nichts */
async function naechsterSchritt(shop: Shop, vorgang: Vorgang, b: ShopBestellung): Promise<Schritt> {
  if (b.problem) throw new VorgangProblem(b.problem);
  if (nichtGanzErstattet(b)) throw new VorgangProblem("Die Bestellung ist im Shop storniert, aber nicht ganz erstattet.");
  if (b.bezahltAm === null) throw new VorgangProblem("Im Shop ist die Bestellung nicht mehr ganz bezahlt.");
  const tag = leistungstag(shop, b);
  if (tag === null) {
    if (ganzErstattet(b))
      throw new VorgangProblem(
        "Die Bestellung ist vor dem Versand ganz erstattet, einen Beleg gibt es dafür nicht. Übernimm sie nicht und verrechne Zahlung und Erstattung in der Bank.",
      );
    return { art: "warten", grund: WARTET_VERSAND };
  }
  const urteil = einordnen(b, await lageAm(shop, tag));
  if (!urteil.ok) throw new VorgangProblem(urteil.grund);
  if (!vorgang.trotzMeldung && (await periodReported(db, tag))) throw new VorgangProblem(GEMELDET);
  switch (weg(shop.belegart, b, urteil)) {
    case "rechnung":
      return { art: "rechnung", urteil, tag };
    case "zahlung":
      return { art: "warten", grund: WARTET_ZAHLUNG };
    case "von_hand":
      throw new VorgangProblem("Übernimm die Rechnung aus dem Shop von Hand unter Rechnungen › Rechnung übernehmen: Sie ist ohne deutsche Umsatzsteuer.");
    case "sammel": {
      if (tag >= today()) return { art: "warten", grund: WARTET_TAG };
      const behandlung = urteil.behandlung === "kleinunternehmer" ? "kleinunternehmer" : "regulaer";
      const euPrivat = urteil.steuerangaben?.euConsumer?.isPrivateCustomer ?? false;
      const euLand = euPrivat ? steuerland(leistungsort(b, leistungVon(b, shop.leistung)).land) : null;
      return { art: "sammel", posten: { vorgangId: vorgang.id, bestellung: b, tag, behandlung, euLand } };
    }
  }
}

async function bestellungUebernehmen(shop: Shop, { vorgang }: OffenerVorgang, b: ShopBestellung, umsatzStand: UmsatzStand): Promise<Tagesbestellung | null> {
  const beleg = await rechnungDerBestellung(shop, b);
  if (beleg?.status === "final") {
    await setzen(vorgang.id, { status: "gebucht", grund: hinweisNachBuchen(beleg.gross, b), invoiceId: beleg.id });
    return null;
  }
  if (beleg) await nurEigenerEntwurf(beleg.id);
  // Ein verknüpfter Entwurf gehört zum heutigen Stand; jeder andere ist aus einem früheren oder einem abgebrochenen Lauf
  const veraltet = beleg !== null && beleg.id !== vorgang.invoiceId;
  const verwerfen = async () => {
    if (beleg) await deleteDraft(SHOP_ACTOR, beleg.id);
  };
  const schritt = await naechsterSchritt(shop, vorgang, b).catch(async (error: unknown) => {
    if (veraltet) await verwerfen();
    throw error;
  });
  if (schritt.art === "rechnung") {
    const { invoiceId, pruefen } = await rechnungZurBestellung(shop, b, schritt.urteil, schritt.tag, umsatzStand, veraltet);
    if (pruefen) await klaeren(vorgang.id, [pruefen, b.hinweis].filter(Boolean).join(" "), invoiceId);
    else await setzen(vorgang.id, { status: "gebucht", grund: b.hinweis ?? "", invoiceId });
    return null;
  }
  await verwerfen();
  if (schritt.art === "sammel") return schritt.posten;
  if (vorgang.grund !== schritt.grund) await setzen(vorgang.id, { grund: schritt.grund });
  return null;
}

export async function offeneVorgaenge(shopId: string, art: Vorgang["art"]): Promise<OffenerVorgang[]> {
  const t = shopVorgaenge;
  return db
    .select({ vorgang: t, daten: shopDaten.daten })
    .from(t)
    .innerJoin(shopDaten, eq(shopDaten.vorgangId, t.id))
    .where(and(eq(t.shopId, shopId), eq(t.art, art), eq(t.status, "offen")))
    .orderBy(asc(t.tag), asc(t.nummer), asc(t.externId));
}

const gruppen = (posten: Tagesbestellung[]): Tagesgruppe[] => {
  const schluessel = (p: Tagesbestellung) => `${p.tag}|${p.behandlung}|${p.euLand ?? ""}`;
  return [...new Set(posten.map(schluessel))].map((key) => {
    const teil = posten.filter((p) => schluessel(p) === key);
    const { tag, behandlung, euLand } = teil[0]!;
    return { tag, behandlung, euLand, posten: teil };
  });
};

async function bestellungenUebernehmen(shop: Shop, umsatzStand: UmsatzStand, weiter: Weiter): Promise<string[]> {
  const fehler: (string | null)[] = [];
  const tagesposten: Tagesbestellung[] = [];
  for (const offen of await offeneVorgaenge(shop.id, "bestellung")) {
    if (offen.daten.art !== "bestellung") continue;
    await weiter();
    try {
      const posten = await bestellungUebernehmen(shop, offen, offen.daten.bestellung, umsatzStand);
      if (posten) tagesposten.push(posten);
    } catch (error) {
      fehler.push(await gescheitert([offen.vorgang.id], error));
    }
  }
  for (const gruppe of gruppen(tagesposten)) {
    await weiter();
    try {
      await sammelbelegBuchen(shop, gruppe, umsatzStand);
    } catch (error) {
      fehler.push(
        await gescheitert(
          gruppe.posten.map((p) => p.vorgangId),
          error,
        ),
      );
    }
  }
  return fehler.filter((f) => f !== null);
}

async function erstattungenUebernehmen(shop: Shop, umsatzStand: UmsatzStand, weiter: Weiter): Promise<string[]> {
  const t = shopVorgaenge;
  const fehler: (string | null)[] = [];
  for (const { vorgang, daten } of await offeneVorgaenge(shop.id, "erstattung")) {
    if (daten.art !== "erstattung") continue;
    await weiter();
    const [bestellung] = await db
      .select()
      .from(t)
      .where(and(eq(t.shopId, shop.id), eq(t.art, "bestellung"), eq(t.externId, vorgang.bestellung)));
    try {
      if (!bestellung) throw new VorgangProblem(VOR_START);
      if (bestellung.status === "uebergangen")
        throw new VorgangProblem("Die Bestellung dazu ist nicht übernommen. Buche die Erstattung von Hand oder übergeh sie auch.");
      // Solange die Bestellung wartet, wartet die Erstattung; zu einer direkt mit der Zahlung gebuchten kommt sie in zahlung.ts
      if (bestellung.status !== "gebucht" || !bestellung.invoiceId) continue;
      const invoiceId = await erstattungBuchen(shop, vorgang, daten, bestellung.invoiceId, umsatzStand);
      await setzen(vorgang.id, { status: "gebucht", grund: "", invoiceId });
    } catch (error) {
      fehler.push(await gescheitert([vorgang.id], error));
    }
  }
  return fehler.filter((f) => f !== null);
}

/** Entwürfe, die eine Person prüfen sollte: Hat sie einen festgeschrieben, ist seine Bestellung übernommen */
export async function gepruefteEntwuerfe(shop: Shop): Promise<void> {
  const [t, i] = [shopVorgaenge, schema.invoices];
  const fertig = await db
    .select({ id: t.id, daten: shopDaten.daten })
    .from(t)
    .innerJoin(i, eq(i.id, t.invoiceId))
    .leftJoin(shopDaten, eq(shopDaten.vorgangId, t.id))
    .where(and(eq(t.shopId, shop.id), eq(t.status, "klaeren"), eq(i.status, "final")));
  // Der Hinweis des Shops gilt weiter; die Angaben dazu löscht das Buchen
  for (const { id, daten } of fertig) await setzen(id, { status: "gebucht", grund: (daten?.art === "bestellung" && daten.bestellung.hinweis) || "" });
}

export async function uebernehmen(shop: Shop, umsatzStand: UmsatzStand, weiter: Weiter): Promise<string[]> {
  return [...(await bestellungenUebernehmen(shop, umsatzStand, weiter)), ...(await erstattungenUebernehmen(shop, umsatzStand, weiter))];
}
