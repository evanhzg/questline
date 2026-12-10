// Reads files out of a mod's jar (a zip): only its directory and the entries asked for, so a pack of
// several hundred mods is read in seconds. Files only; nothing of the running game is read.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";
import { inflateRawSync } from "node:zlib";

export type JarEntry = { name: string; method: number; size: number; offset: number };

const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

/** The entries of a zip held in `buf` (whole file) or read through `read`, from its central directory. */
export function zipEntries(
  read: (pos: number, len: number) => Buffer,
  fileSize: number,
): JarEntry[] {
  // The end record sits in the last 22 bytes, plus a comment of up to 64 KiB.
  const tailLen = Math.min(fileSize, 22 + 0xffff);
  const tail = read(fileSize - tailLen, tailLen);
  let at = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD) {
      at = i;
      break;
    }
  }
  if (at < 0) throw new Error("not a zip file");
  const count = tail.readUInt16LE(at + 10);
  const dirSize = tail.readUInt32LE(at + 12);
  const dirOffset = tail.readUInt32LE(at + 16);
  if (dirOffset === 0xffffffff) throw new Error("zip64 is not read");
  const dir = read(dirOffset, dirSize);
  const out: JarEntry[] = [];
  let p = 0;
  for (let n = 0; n < count && p + 46 <= dir.length; n++) {
    if (dir.readUInt32LE(p) !== CENTRAL) break;
    const method = dir.readUInt16LE(p + 10);
    const size = dir.readUInt32LE(p + 20);
    const nameLen = dir.readUInt16LE(p + 28);
    const extraLen = dir.readUInt16LE(p + 30);
    const commentLen = dir.readUInt16LE(p + 32);
    const offset = dir.readUInt32LE(p + 42);
    const name = dir.toString("utf8", p + 46, p + 46 + nameLen);
    out.push({ name, method, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

/** One entry's bytes, stored or deflated; null for any other compression. */
export function zipEntry(read: (pos: number, len: number) => Buffer, e: JarEntry): Buffer | null {
  const head = read(e.offset, 30);
  if (head.readUInt32LE(0) !== LOCAL) return null;
  const start = e.offset + 30 + head.readUInt16LE(26) + head.readUInt16LE(28);
  const size = (() => {
    // The compressed size is in the central directory's copy; read it from the local header when set.
    const local = head.readUInt32LE(18);
    return local || e.size;
  })();
  const data = read(start, size);
  if (e.method === 0) return data;
  if (e.method === 8) return inflateRawSync(data);
  return null;
}

/** An open jar: its entries, and a way to read the ones wanted. Close it when done. */
export function openJar(path: string) {
  const fd = openSync(path, "r");
  const size = fstatSync(fd).size;
  const read = (pos: number, len: number) => {
    const buf = Buffer.alloc(len);
    let got = 0;
    while (got < len) {
      const n = readSync(fd, buf, got, len - got, pos + got);
      if (n === 0) break;
      got += n;
    }
    return buf.subarray(0, got);
  };
  let entries: JarEntry[];
  try {
    entries = zipEntries(read, size);
  } catch (err) {
    closeSync(fd);
    throw err;
  }
  return {
    entries,
    text(e: JarEntry): string | null {
      const b = zipEntry(read, e);
      return b ? b.toString("utf8") : null;
    },
    bytes: (e: JarEntry): Buffer | null => zipEntry(read, e),
    close: () => closeSync(fd),
  };
}
