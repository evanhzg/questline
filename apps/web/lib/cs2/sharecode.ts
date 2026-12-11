// CS2 match share codes (CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx). A code packs the match id, the
// reservation id and the GOTV port, which 6.2 needs to find the demo. 18 bytes, base 57.
const ALPHABET = "ABCDEFGHJKLMNOPQRSTUVWXYZabcdefhijkmnopqrstuvwxyz23456789";
export const SHARE_CODE_RE = new RegExp(`^CSGO(-[${ALPHABET}]{5}){5}$`);

export interface DecodedShareCode {
  matchId: string;
  reservationId: string;
  tvPort: number;
}

const le = (bytes: number[]) => bytes.reduceRight((n, b) => (n << 8n) | BigInt(b), 0n);

export function decodeShareCode(code: string): DecodedShareCode {
  if (!SHARE_CODE_RE.test(code)) throw new Error("Not a match share code.");
  const chars = code.slice(5).replaceAll("-", "").split("").reverse();
  let big = 0n;
  for (const c of chars) big = big * 57n + BigInt(ALPHABET.indexOf(c));
  const bytes: number[] = [];
  for (let i = 0; i < 18; i++) {
    bytes.unshift(Number(big & 0xffn));
    big >>= 8n;
  }
  return {
    matchId: le(bytes.slice(0, 8)).toString(),
    reservationId: le(bytes.slice(8, 16)).toString(),
    tvPort: Number(le(bytes.slice(16, 18))),
  };
}

export function encodeShareCode({ matchId, reservationId, tvPort }: DecodedShareCode): string {
  const bytes: number[] = [];
  const put = (v: bigint, n: number) => {
    for (let i = 0; i < n; i++) bytes.push(Number((v >> BigInt(8 * i)) & 0xffn));
  };
  put(BigInt(matchId), 8);
  put(BigInt(reservationId), 8);
  put(BigInt(tvPort), 2);
  let big = bytes.reduce((n, b) => (n << 8n) | BigInt(b), 0n);
  let out = "";
  for (let i = 0; i < 25; i++) {
    out += ALPHABET[Number(big % 57n)];
    big /= 57n;
  }
  return `CSGO-${out.match(/.{5}/g)!.join("-")}`;
}

/** Steam's match history authentication code, as Steam shows it: XXXX-XXXXX-XXXX. */
export const AUTH_CODE_RE = /^[A-Z0-9]{4}-[A-Z0-9]{5}-[A-Z0-9]{4}$/;
