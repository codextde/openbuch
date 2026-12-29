import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "../middleware.ts";
import {
  bankwechselSchema,
  bankwechselStand,
  bankwechselZuruecknehmen,
  bankWechseln,
  einzahlungsCode,
  einzahlungSchema,
  partnerErledigt,
  partnerErledigtSchema,
  summeSetzen,
} from "../modules/bank/index.ts";
import { today } from "../today.ts";

export const getBankwechsel = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(z.uuid().nullable())
  .handler(({ data }) => bankwechselStand(data, today()));

export const bankWechselnFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(bankwechselSchema)
  .handler(({ data, context }) => bankWechseln(context.user.id, data, today()));

export const undoBankwechselFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.uuid())
  .handler(({ data, context }) => bankwechselZuruecknehmen(context.user.id, data));

export const partnerErledigtFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(partnerErledigtSchema)
  .handler(({ data, context }) => partnerErledigt(context.user.id, data));

export const getEinzahlungsCode = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator(einzahlungSchema)
  .handler(({ data }) => einzahlungsCode(data));

export const saveGesamtstandFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(z.array(z.uuid()).max(200))
  .handler(({ data, context }) => summeSetzen(context.user.id, data));
