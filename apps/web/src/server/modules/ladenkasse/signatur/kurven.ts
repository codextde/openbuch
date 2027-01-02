/*
 * Elliptische Kurven für die Prüfung von TSE-Signaturen. Zertifizierte TSE signieren meist auf Brainpool-Kurven
 * (RFC 5639); die Kryptobibliothek von Bun kennt sie nicht, deshalb rechnet OpenBuch selbst. Nur zum Prüfen gedacht:
 * Nichts hier läuft in konstanter Zeit, und im Betrieb rechnet hier nie ein geheimer Schlüssel.
 */

export interface Kurve {
  name: string;
  /** Länge einer Koordinate in Byte */
  bytes: number;
  p: bigint;
  a: bigint;
  b: bigint;
  n: bigint;
  g: Punkt;
}

export type Punkt = readonly [x: bigint, y: bigint];
/** Jacobi-Koordinaten; z = 0 ist der unendlich ferne Punkt */
type Jacobi = readonly [x: bigint, y: bigint, z: bigint];

const zahl = (hex: string) => BigInt(`0x${hex.replace(/\s+/g, "")}`);

function kurve(name: string, bytes: number, werte: Record<"p" | "a" | "b" | "x" | "y" | "n", string>): Kurve {
  const { p, a, b, x, y, n } = werte;
  return { name, bytes, p: zahl(p), a: zahl(a), b: zahl(b), n: zahl(n), g: [zahl(x), zahl(y)] };
}

export const KURVEN: readonly Kurve[] = [
  kurve("brainpoolP256r1", 32, {
    p: "A9FB57DBA1EEA9BC3E660A909D838D726E3BF623D52620282013481D1F6E5377",
    a: "7D5A0975FC2C3057EEF67530417AFFE7FB8055C126DC5C6CE94A4B44F330B5D9",
    b: "26DC5C6CE94A4B44F330B5D9BBD77CBF958416295CF7E1CE6BCCDC18FF8C07B6",
    x: "8BD2AEB9CB7E57CB2C4B482FFC81B7AFB9DE27E1E3BD23C23A4453BD9ACE3262",
    y: "547EF835C3DAC4FD97F8461A14611DC9C27745132DED8E545C1D54C72F046997",
    n: "A9FB57DBA1EEA9BC3E660A909D838D718C397AA3B561A6F7901E0E82974856A7",
  }),
  kurve("secp256r1", 32, {
    p: "FFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF",
    a: "FFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFC",
    b: "5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B",
    x: "6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296",
    y: "4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5",
    n: "FFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551",
  }),
  kurve("brainpoolP384r1", 48, {
    p: "8CB91E82A3386D280F5D6F7E50E641DF152F7109ED5456B412B1DA197FB71123ACD3A729901D1A71874700133107EC53",
    a: "7BC382C63D8C150C3C72080ACE05AFA0C2BEA28E4FB22787139165EFBA91F90F8AA5814A503AD4EB04A8C7DD22CE2826",
    b: "04A8C7DD22CE28268B39B55416F0447C2FB77DE107DCD2A62E880EA53EEB62D57CB4390295DBC9943AB78696FA504C11",
    x: "1D1C64F068CF45FFA2A63A81B7C13F6B8847A3E77EF14FE3DB7FCAFE0CBD10E8E826E03436D646AAEF87B2E247D4AF1E",
    y: "8ABE1D7520F9C2A45CB1EB8E95CFD55262B70B29FEEC5864E19C054FF99129280E4646217791811142820341263C5315",
    n: "8CB91E82A3386D280F5D6F7E50E641DF152F7109ED5456B31F166E6CAC0425A7CF3AB6AF6B7FC3103B883202E9046565",
  }),
  kurve("secp384r1", 48, {
    p: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFFFF0000000000000000FFFFFFFF",
    a: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEFFFFFFFF0000000000000000FFFFFFFC",
    b: "B3312FA7E23EE7E4988E056BE3F82D19181D9C6EFE8141120314088F5013875AC656398D8A2ED19D2A85C8EDD3EC2AEF",
    x: "AA87CA22BE8B05378EB1C71EF320AD746E1D3B628BA79B9859F741E082542A385502F25DBF55296C3A545E3872760AB7",
    y: "3617DE4A96262C6F5D9E98BF9292DC29F8F41DBD289A147CE9DA3113B5F0B8C00A60B1CE1D7E819D7A431D7C90EA0E5F",
    n: "FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF581A0DB248B0A77AECEC196ACCC52973",
  }),
  kurve("brainpoolP512r1", 64, {
    p: "AADD9DB8DBE9C48B3FD4E6AE33C9FC07CB308DB3B3C9D20ED6639CCA703308717D4D9B009BC66842AECDA12AE6A380E62881FF2F2D82C68528AA6056583A48F3",
    a: "7830A3318B603B89E2327145AC234CC594CBDD8D3DF91610A83441CAEA9863BC2DED5D5AA8253AA10A2EF1C98B9AC8B57F1117A72BF2C7B9E7C1AC4D77FC94CA",
    b: "3DF91610A83441CAEA9863BC2DED5D5AA8253AA10A2EF1C98B9AC8B57F1117A72BF2C7B9E7C1AC4D77FC94CADC083E67984050B75EBAE5DD2809BD638016F723",
    x: "81AEE4BDD82ED9645A21322E9C4C6A9385ED9F70B5D916C1B43B62EEF4D0098EFF3B1F78E2D0D48D50D1687B93B97D5F7C6D5047406A5E688B352209BCB9F822",
    y: "7DDE385D566332ECC0EABFA9CF7822FDF209F70024A57B1AA000C55B881F8111B2DCDE494A5F485E5BCA4BD88A2763AED1CA2B2FA8F0540678CD1E0F3AD80892",
    n: "AADD9DB8DBE9C48B3FD4E6AE33C9FC07CB308DB3B3C9D20ED6639CCA70330870553E5C414CA92619418661197FAC10471DB1D381085DDADDB58796829CA90069",
  }),
];

const mod = (wert: bigint, m: bigint) => ((wert % m) + m) % m;

export function potenz(basis: bigint, exponent: bigint, m: bigint): bigint {
  return [...exponent.toString(2)].reduce((ergebnis, bit) => {
    const quadrat = (ergebnis * ergebnis) % m;
    return bit === "1" ? (quadrat * mod(basis, m)) % m : quadrat;
  }, 1n);
}

/** Kehrwert nach dem kleinen Satz von Fermat; p und n jeder Kurve sind prim */
export const kehrwert = (wert: bigint, m: bigint) => potenz(wert, m - 2n, m);

const UNENDLICH: Jacobi = [1n, 1n, 0n];

function verdopple({ p, a }: Kurve, [x, y, z]: Jacobi): Jacobi {
  if (z === 0n || y === 0n) return UNENDLICH;
  const y2 = (y * y) % p;
  const s = (4n * x * y2) % p;
  const z2 = (z * z) % p;
  const m = (3n * x * x + a * z2 * z2) % p;
  const neu = mod(m * m - 2n * s, p);
  return [neu, mod(m * (s - neu) - 8n * y2 * y2, p), (2n * y * z) % p];
}

function addiere(k: Kurve, l: Jacobi, r: Jacobi): Jacobi {
  if (l[2] === 0n) return r;
  if (r[2] === 0n) return l;
  const { p } = k;
  const [z1, z2] = [(l[2] * l[2]) % p, (r[2] * r[2]) % p];
  const [u1, u2] = [(l[0] * z2) % p, (r[0] * z1) % p];
  const [s1, s2] = [(l[1] * z2 * r[2]) % p, (r[1] * z1 * l[2]) % p];
  if (u1 === u2) return s1 === s2 ? verdopple(k, l) : UNENDLICH;
  const h = mod(u2 - u1, p);
  const d = mod(s2 - s1, p);
  const h2 = (h * h) % p;
  const h3 = (h2 * h) % p;
  const v = (u1 * h2) % p;
  const x = mod(d * d - h3 - 2n * v, p);
  return [x, mod(d * (v - x) - s1 * h3, p), (h * l[2] * r[2]) % p];
}

const vervielfache = (k: Kurve, [x, y]: Punkt, faktor: bigint): Jacobi =>
  [...faktor.toString(2)].reduce<Jacobi>((summe, bit) => {
    const doppelt = verdopple(k, summe);
    return bit === "1" ? addiere(k, doppelt, [x, y, 1n]) : doppelt;
  }, UNENDLICH);

function affin({ p }: Kurve, [x, y, z]: Jacobi): Punkt | null {
  if (z === 0n) return null;
  const invers = kehrwert(z, p);
  const quadrat = (invers * invers) % p;
  return [(x * quadrat) % p, (y * quadrat * invers) % p];
}

export const mal = (k: Kurve, punkt: Punkt, faktor: bigint): Punkt | null => affin(k, vervielfache(k, punkt, faktor));

export const aufKurve = ({ p, a, b }: Kurve, [x, y]: Punkt): boolean => x < p && y < p && mod(y * y - (x * x * x + a * x + b), p) === 0n;

/** ECDSA-Prüfung (BSI TR-03111, 4.2.1.2): `hash` ist auf die Länge von n gekürzt */
export function ecdsaGueltig(k: Kurve, schluessel: Punkt, hash: bigint, r: bigint, s: bigint): boolean {
  if (r <= 0n || r >= k.n || s <= 0n || s >= k.n || !aufKurve(k, schluessel)) return false;
  const w = kehrwert(s, k.n);
  const punkt = affin(k, addiere(k, vervielfache(k, k.g, (hash * w) % k.n), vervielfache(k, schluessel, (r * w) % k.n)));
  return punkt !== null && punkt[0] % k.n === r;
}
