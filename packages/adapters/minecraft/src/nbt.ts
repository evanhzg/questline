// Minecraft's binary NBT (5.11), as structure files hold it (big-endian, after gunzip). Pure: bytes in,
// plain values out. Compounds become objects, lists and arrays become arrays, longs become bigints.

export type Nbt =
  | number
  | bigint
  | string
  | Nbt[]
  | Int8Array
  | Int32Array
  | BigInt64Array
  | { [key: string]: Nbt };

/** Deeper than any real structure file goes: a guard against a crafted file. */
const MAX_DEPTH = 64;

/** The root compound of an NBT file, uncompressed. Throws on a file that does not read as NBT. */
export function readNbt(bytes: Uint8Array): { [key: string]: Nbt } {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const need = (n: number) => {
    if (n < 0 || p + n > bytes.length) throw new Error("NBT ends too early");
  };
  const u8 = () => (need(1), view.getUint8(p++));
  const i8 = () => (need(1), view.getInt8(p++));
  const i16 = () => (need(2), (p += 2), view.getInt16(p - 2));
  const u16 = () => (need(2), (p += 2), view.getUint16(p - 2));
  const i32 = () => (need(4), (p += 4), view.getInt32(p - 4));
  const i64 = () => (need(8), (p += 8), view.getBigInt64(p - 8));
  const f32 = () => (need(4), (p += 4), view.getFloat32(p - 4));
  const f64 = () => (need(8), (p += 8), view.getFloat64(p - 8));
  const str = () => {
    const n = u16();
    need(n);
    const s = new TextDecoder().decode(bytes.subarray(p, p + n));
    p += n;
    return s;
  };
  const count = () => {
    const n = i32();
    if (n < 0) throw new Error("NBT has a negative length");
    return n;
  };

  const payload = (type: number, depth: number): Nbt => {
    if (depth > MAX_DEPTH) throw new Error("NBT nests too deep");
    switch (type) {
      case 1:
        return i8();
      case 2:
        return i16();
      case 3:
        return i32();
      case 4:
        return i64();
      case 5:
        return f32();
      case 6:
        return f64();
      case 7: {
        const n = count();
        need(n);
        const out = new Int8Array(bytes.slice(p, p + n).buffer);
        p += n;
        return out;
      }
      case 8:
        return str();
      case 9: {
        const t = u8();
        const n = count();
        // An empty list may say any type; anything else must be a real one.
        if (n > 0 && (t < 1 || t > 12)) throw new Error(`NBT list of unknown type ${t}`);
        need(n); // every element takes at least a byte, so a huge count fails at once
        const out: Nbt[] = [];
        for (let i = 0; i < n; i++) out.push(payload(t, depth + 1));
        return out;
      }
      case 10: {
        const out: { [key: string]: Nbt } = {};
        for (;;) {
          const t = u8();
          if (t === 0) return out;
          const name = str();
          out[name] = payload(t, depth + 1);
        }
      }
      case 11: {
        const n = count();
        need(n * 4);
        const out = new Int32Array(n);
        for (let i = 0; i < n; i++) out[i] = i32();
        return out;
      }
      case 12: {
        const n = count();
        need(n * 8);
        const out = new BigInt64Array(n);
        for (let i = 0; i < n; i++) out[i] = i64();
        return out;
      }
      default:
        throw new Error(`NBT tag of unknown type ${type}`);
    }
  };

  if (u8() !== 10) throw new Error("NBT does not start with a compound");
  str(); // the root's name, usually empty
  return payload(10, 0) as { [key: string]: Nbt };
}

/** Gzip starts with these two bytes. */
export const isGzip = (b: Uint8Array) => b.length > 2 && b[0] === 0x1f && b[1] === 0x8b;
