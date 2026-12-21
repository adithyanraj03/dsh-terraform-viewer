// vendor/terraform-plan-viewer/src/core/tfplan.ts
import { inflateRawSync } from "node:zlib";
var MAX_INFLATE = 64 * 1024 * 1024;
var MAX_INFLATE_TOTAL = 96 * 1024 * 1024;
function readEntries(buf) {
  const min = Math.max(0, buf.length - 22 - 65535);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 101010256) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return [];
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const entries = [];
  for (let i = 0; i < count && p + 46 <= buf.length; i++) {
    if (buf.readUInt32LE(p) !== 33639248) break;
    const method = buf.readUInt16LE(p + 10);
    const compressedSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const offset = buf.readUInt32LE(p + 42);
    const name = buf.toString("utf8", p + 46, p + 46 + nameLen);
    entries.push({ name, method, compressedSize, size, offset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}
function readEntry(buf, e, max = MAX_INFLATE) {
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 67324752) return void 0;
  const nameLen = buf.readUInt16LE(e.offset + 26);
  const extraLen = buf.readUInt16LE(e.offset + 28);
  const start = e.offset + 30 + nameLen + extraLen;
  if (e.compressedSize > buf.length - start || e.size > max) return void 0;
  const data = buf.subarray(start, start + e.compressedSize);
  try {
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRawSync(data, { maxOutputLength: max });
  } catch {
    return void 0;
  }
  return void 0;
}
function protoStrings(buf) {
  const out = /* @__PURE__ */ new Map();
  let p = 0;
  const varint = () => {
    let shift = 0;
    let v = 0;
    while (p < buf.length) {
      const b = buf[p++];
      v += (b & 127) * 2 ** shift;
      if (!(b & 128)) return v;
      shift += 7;
      if (shift > 63) return void 0;
    }
    return void 0;
  };
  while (p < buf.length) {
    const tag = varint();
    if (tag === void 0) break;
    const field = Math.floor(tag / 8);
    const wire = tag & 7;
    if (wire === 0) {
      if (varint() === void 0) break;
    } else if (wire === 1) p += 8;
    else if (wire === 5) p += 4;
    else if (wire === 2) {
      const len = varint();
      if (len === void 0 || p + len > buf.length) break;
      const s = buf.subarray(p, p + len);
      p += len;
      if (len < 256) {
        const text = s.toString("utf8");
        if (/^[\x20-\x7e]*$/.test(text)) out.set(field, [...out.get(field) ?? [], text]);
      }
    } else break;
  }
  return out;
}
function inspectBinaryPlan(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = readEntries(buf);
  const info = { flavor: "unknown", entries: entries.map((e) => e.name) };
  let tofu = false;
  let terraform = false;
  const seen = /* @__PURE__ */ new Set();
  let budget = MAX_INFLATE_TOTAL;
  for (const e of entries) {
    if (e.name !== "tfplan" && e.name !== "tfstate" && e.name !== ".terraform.lock.hcl") continue;
    if (seen.has(e.name)) continue;
    seen.add(e.name);
    if (budget <= 0) break;
    const data = readEntry(buf, e, Math.min(MAX_INFLATE, budget));
    if (!data) continue;
    budget -= data.length;
    const text = data.toString("latin1");
    if (text.includes("registry.opentofu.org")) tofu = true;
    if (text.includes("registry.terraform.io")) terraform = true;
    if (e.name === "tfplan") {
      const fields = protoStrings(data);
      const v = fields.get(14)?.find((s) => /^\d+\.\d+\.\d+/.test(s)) ?? [...fields.values()].flat().find((s) => /^\d+\.\d+\.\d+(?:-[\w.]+)?$/.test(s));
      if (v) info.version = v;
    } else if (e.name === "tfstate" && !info.version) {
      const m = /"terraform_version"\s*:\s*"([^"]+)"/.exec(text);
      if (m) info.version = m[1];
    }
  }
  info.flavor = tofu ? "opentofu" : terraform ? "terraform" : "unknown";
  return info;
}
export {
  inspectBinaryPlan
};
