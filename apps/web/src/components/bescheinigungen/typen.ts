import type { getKrankheit } from "../../server/functions/krankmeldungen.ts";

export type Krankheit = NonNullable<Awaited<ReturnType<typeof getKrankheit>>>;
