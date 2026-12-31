import { mitSummen, type SvBeitraege } from "../sozialversicherung/typen.ts";

/** Bemessung und Beiträge nur aus dem gezahlten Entgelt, ohne das fiktive bei Kurzarbeit */
export function ohneFiktives(sv: SvBeitraege): SvBeitraege {
  const { fiktiv, ...rest } = sv;
  if (!fiktiv) return sv;
  const { beitraege: b, zuschuss: z } = fiktiv;
  const kvPv = sv.bemessung.kvPv - fiktiv.kv;
  const pv = (sv.bemessung.pv ?? sv.bemessung.kvPv) - fiktiv.pv;
  const { pv: _, ...bemessung } = sv.bemessung;
  return mitSummen({
    ...rest,
    ...(sv.zuschuss && z ? { zuschuss: { ...sv.zuschuss, kv: sv.zuschuss.kv - z.kv, pv: sv.zuschuss.pv - z.pv } } : {}),
    bemessung: { ...bemessung, kvPv, rvAv: sv.bemessung.rvAv - fiktiv.rv, ...(pv === kvPv ? {} : { pv }) },
    kv: { an: sv.kv.an, ag: sv.kv.ag - b.kv },
    kvZusatz: { an: sv.kvZusatz.an, ag: sv.kvZusatz.ag - b.kvZusatz },
    pv: { an: sv.pv.an, ag: sv.pv.ag - b.pv },
    rv: { an: sv.rv.an, ag: sv.rv.ag - b.rv },
  });
}
