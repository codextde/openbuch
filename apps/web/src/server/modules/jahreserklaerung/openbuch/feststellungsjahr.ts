import type { Wirtschaftsjahr } from "@haben/core";
import { db, type Db, type Tx } from "../../../db/index.ts";
import { loadCompany, wirtschaftsjahrDerFirma } from "../../stammdaten/index.ts";

/** Zeitraum der Feststellung: das Wirtschaftsjahr, das im Jahr endet (§ 4a Abs. 2 Nr. 2 EStG); meist das Kalenderjahr */
export const feststellungsjahr = async (year: number, q: Db | Tx = db): Promise<Wirtschaftsjahr> => wirtschaftsjahrDerFirma(await loadCompany(q), year);
