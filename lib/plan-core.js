// vendor/terraform-plan-viewer/src/core/model.ts
var UNKNOWN_PART = "(known after apply)";
var DESTRUCTIVE = /* @__PURE__ */ new Set(["delete", "replace"]);
var ACTION_ORDER = { delete: 0, replace: 1, create: 2, update: 3, import: 4, move: 5, forget: 6, read: 7, "no-op": 8 };
var ACTION_LABEL = {
  create: "create",
  update: "update",
  delete: "destroy",
  replace: "replace",
  read: "read",
  "no-op": "no change",
  move: "move",
  import: "import",
  forget: "forget"
};
function actionSymbol(action, order) {
  switch (action) {
    case "create":
      return "+";
    case "update":
      return "~";
    case "delete":
      return "-";
    case "replace":
      return order === "create-delete" ? "+/-" : "-/+";
    case "read":
      return "<=";
    case "move":
      return ">>";
    case "import":
      return "<-";
    case "forget":
      return ".";
    default:
      return " ";
  }
}
function emptyCounts() {
  return { create: 0, update: 0, delete: 0, replace: 0, read: 0, move: 0, import: 0, forget: 0, noop: 0, drift: 0, outputs: 0 };
}
function countPlan(resources, drift, outputs) {
  const c = emptyCounts();
  for (const r of resources) {
    switch (r.action) {
      case "create":
        c.create++;
        break;
      case "update":
        c.update++;
        break;
      case "delete":
        c.delete++;
        break;
      case "replace":
        c.replace++;
        break;
      case "read":
        c.read++;
        break;
      case "move":
        c.move++;
        break;
      case "import":
        c.import++;
        break;
      case "forget":
        c.forget++;
        break;
      default:
        c.noop++;
    }
    if (r.previousAddress && r.action !== "move") c.move++;
    if (r.importId !== void 0 && r.action !== "import") c.import++;
  }
  c.drift = drift.length;
  c.outputs = outputs.filter((o) => o.action !== "no-op").length;
  return c;
}
function summaryLine(c) {
  const parts = [`${c.create} to add`, `${c.update} to change`, `${c.delete} to destroy`];
  if (c.replace) parts.push(`${c.replace} to replace`);
  if (c.import) parts.push(`${c.import} to import`);
  if (c.move) parts.push(`${c.move} moved`);
  if (c.forget) parts.push(`${c.forget} to forget`);
  if (c.read) parts.push(`${c.read} to read`);
  return parts.join(", ");
}
function hasChanges(c) {
  return c.create + c.update + c.delete + c.replace + c.import + c.move + c.forget + c.outputs > 0;
}
function modulePath(module) {
  if (!module) return [];
  const parts = [];
  const re = /module\.([^.[]+(?:\[[^\]]*\])?)/g;
  let m;
  while (m = re.exec(module)) parts.push(m[1]);
  return parts;
}
function splitAddress(address) {
  const re = /^((?:module\.[^.[]+(?:\[[^\]]*\])?\.)*)(.*)$/;
  const m = re.exec(address);
  return { module: m[1].replace(/\.$/, ""), resource: m[2] };
}
function parseResourceAddress(resource) {
  let mode = "managed";
  let s = resource;
  if (s.startsWith("data.")) {
    mode = "data";
    s = s.slice(5);
  }
  const m = /^([^.[]+)\.([^.[]+)(?:\[(.*)\])?$/.exec(s);
  if (!m) return { mode, type: s, name: "" };
  let index;
  if (m[3] !== void 0) {
    const raw = m[3];
    if (/^-?\d+$/.test(raw)) index = Number(raw);
    else if (raw.startsWith('"') && raw.endsWith('"')) {
      try {
        index = JSON.parse(raw);
      } catch {
        index = raw.slice(1, -1);
      }
    } else index = raw;
  }
  return { mode, type: m[1], name: m[2], index };
}
function joinPath(parent, key) {
  if (typeof key === "number") return `${parent}[${key}]`;
  if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)) return parent ? `${parent}.${key}` : key;
  return `${parent}[${JSON.stringify(key)}]`;
}

// vendor/terraform-plan-viewer/src/core/diff.ts
var isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
function equal(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) if (!equal(a[i], b[i])) return false;
    return true;
  }
  if (Array.isArray(b)) return false;
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  for (const k of ka) if (!(k in b) || !equal(a[k], b[k])) return false;
  return true;
}
function at(mirror, key) {
  if (mirror === true) return true;
  if (mirror === null || typeof mirror !== "object") return void 0;
  if (Array.isArray(mirror)) return typeof key === "number" ? mirror[key] : void 0;
  return mirror[String(key)];
}
function anyTrue(mirror) {
  if (mirror === true) return true;
  if (mirror === null || typeof mirror !== "object") return false;
  for (const v of Array.isArray(mirror) ? mirror : Object.values(mirror)) if (anyTrue(v)) return true;
  return false;
}
function withUnknownParts(v, unk) {
  if (unk === true) return UNKNOWN_PART;
  if (Array.isArray(unk)) {
    const list = Array.isArray(v) ? [...v] : [];
    unk.forEach((u, i) => {
      if (anyTrue(u)) list[i] = withUnknownParts(list[i], u);
    });
    for (let i = 0; i < list.length; i++) if (list[i] === void 0) list[i] = null;
    return list;
  }
  if (unk !== null && typeof unk === "object") {
    const obj = v !== null && typeof v === "object" && !Array.isArray(v) ? { ...v } : {};
    for (const [k, u] of Object.entries(unk)) if (anyTrue(u)) obj[k] = withUnknownParts(obj[k], u);
    return obj;
  }
  return v ?? null;
}
function parseEncodedJson(s) {
  const t = s.trim();
  if (!(t.startsWith("{") && t.endsWith("}")) && !(t.startsWith("[") && t.endsWith("]"))) return void 0;
  try {
    const v = JSON.parse(t);
    return v !== null && typeof v === "object" ? v : void 0;
  } catch {
    return void 0;
  }
}
function canonical(v) {
  if (v === void 0) return "u";
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(",")}}`;
}
var LCS_LIMIT = 4e6;
function alignLists(b, a) {
  const out = [];
  if (b.length * a.length > LCS_LIMIT) {
    const n2 = Math.max(b.length, a.length);
    for (let i2 = 0; i2 < n2; i2++) out.push([i2 < b.length ? i2 : void 0, i2 < a.length ? i2 : void 0]);
    return out;
  }
  const n = b.length;
  const m = a.length;
  const ids = /* @__PURE__ */ new Map();
  const idOf = (v) => {
    const k = canonical(v);
    let id = ids.get(k);
    if (id === void 0) ids.set(k, id = ids.size);
    return id;
  };
  const ib = b.map(idOf);
  const ia = a.map(idOf);
  const dp = [];
  for (let i2 = 0; i2 <= n; i2++) dp.push(new Uint32Array(m + 1));
  for (let i2 = n - 1; i2 >= 0; i2--)
    for (let j2 = m - 1; j2 >= 0; j2--) dp[i2][j2] = ib[i2] === ia[j2] ? dp[i2 + 1][j2 + 1] + 1 : Math.max(dp[i2 + 1][j2], dp[i2][j2 + 1]);
  let i = 0;
  let j = 0;
  const pendingB = [];
  const pendingA = [];
  const flush = () => {
    const k = Math.max(pendingB.length, pendingA.length);
    for (let x = 0; x < k; x++) out.push([pendingB[x], pendingA[x]]);
    pendingB.length = 0;
    pendingA.length = 0;
  };
  while (i < n && j < m) {
    if (ib[i] === ia[j]) {
      flush();
      out.push([i++, j++]);
    } else if (dp[i + 1][j] >= dp[i][j + 1]) pendingB.push(i++);
    else pendingA.push(j++);
  }
  while (i < n) pendingB.push(i++);
  while (j < m) pendingA.push(j++);
  flush();
  return out;
}
function diffChange(input) {
  const forces = /* @__PURE__ */ new Set();
  for (const p of input.replacePaths ?? []) {
    let path = "";
    for (const k of p) path = joinPath(path, k);
    forces.add(path);
  }
  const root = diffValue("", "", input.before, input.after, input.afterUnknown, input.beforeSensitive, input.afterSensitive, forces);
  return root.children ?? [];
}
function diffValue(key, path, b, a, unk, bs, as, forces) {
  const attr = { key, path, kind: "same" };
  if (bs === true) attr.beforeSensitive = true;
  if (as === true) attr.afterSensitive = true;
  if (forces.has(path)) attr.forcesReplacement = true;
  const unknown = unk === true;
  if (unknown) attr.afterUnknown = true;
  if (isObj(b) && (isObj(a) || a === void 0 && unknown && isObj(unk))) {
    const ao = isObj(a) ? a : {};
    const keys = [.../* @__PURE__ */ new Set([...Object.keys(b), ...Object.keys(ao), ...isObj(unk) ? Object.keys(unk) : []])].sort();
    attr.children = keys.map((k) => diffValue(k, joinPath(path, k), b[k], ao[k], at(unk, k), at(bs, k), at(as, k), forces));
    attr.kind = kindOfChildren(attr.children);
    if (attr.children.length === 0 && (unknown || !equal(b, a))) attr.kind = "change";
    if (unknown && isObj(unk)) attr.afterUnknown = false;
    return finish(attr, b, a);
  }
  if (Array.isArray(b) && Array.isArray(a)) {
    attr.children = [];
    const pairs = alignLists(b, a);
    let idx = 0;
    for (const [bi, ai] of pairs) {
      const bv = bi === void 0 ? void 0 : b[bi];
      const av = ai === void 0 ? void 0 : a[ai];
      const k = ai ?? bi ?? idx;
      const p = ai === void 0 && bi !== void 0 ? `${path}[was ${bi}]` : joinPath(path, k);
      attr.children.push(diffValue(`[${k}]`, p, bv, av, ai === void 0 ? void 0 : at(unk, ai), bi === void 0 ? void 0 : at(bs, bi), ai === void 0 ? void 0 : at(as, ai), forces));
      idx++;
    }
    attr.kind = kindOfChildren(attr.children);
    return finish(attr, b, a);
  }
  const afterIsContainer = isObj(a) || Array.isArray(a) || a === void 0 && (isObj(unk) || Array.isArray(unk));
  if ((b === void 0 || b === null && afterIsContainer) && !unknown && afterIsContainer) {
    attr.kind = "add";
    attr.children = leaves(a ?? (Array.isArray(unk) ? [] : {}), path, "add", as, forces, unk);
    return finish(attr, b, a);
  }
  if ((a === void 0 || a === null) && !unknown && (isObj(b) || Array.isArray(b))) {
    attr.kind = "remove";
    attr.children = leaves(b, path, "remove", bs, forces);
    return finish(attr, b, a);
  }
  if (typeof b === "string" && typeof a === "string" && b !== a && !attr.beforeSensitive && !attr.afterSensitive) {
    const bj = parseEncodedJson(b);
    const aj = bj === void 0 ? void 0 : parseEncodedJson(a);
    if (bj !== void 0 && aj !== void 0) {
      const inner = diffValue(key, path, bj, aj, void 0, void 0, void 0, forces);
      if (inner.kind !== "same") {
        inner.encoded = "json";
        inner.before = b;
        inner.after = a;
        if (attr.forcesReplacement) inner.forcesReplacement = true;
        return inner;
      }
    }
  }
  if (!attr.beforeSensitive && b !== null && typeof b === "object" && anyTrue(bs)) attr.beforeSensitive = true;
  if (!attr.afterSensitive && a !== null && typeof a === "object" && anyTrue(as)) attr.afterSensitive = true;
  if (unknown) attr.kind = b === void 0 ? "add" : "change";
  else if (b === void 0 && a === void 0) attr.kind = "same";
  else if (b === void 0) attr.kind = a === null ? "same" : "add";
  else if (a === void 0) attr.kind = b === null ? "same" : "remove";
  else attr.kind = equal(b, a) ? "same" : "change";
  if ((attr.kind === "add" || attr.kind === "remove") && !attr.beforeSensitive && !attr.afterSensitive) {
    const v = attr.kind === "add" ? a : b;
    const parsed = typeof v === "string" ? parseEncodedJson(v) : void 0;
    if (parsed !== void 0) {
      attr.children = leaves(parsed, path, attr.kind, void 0, forces);
      attr.encoded = "json";
    }
  }
  return finish(attr, b, a);
}
function finish(attr, b, a) {
  if (b !== void 0) attr.before = b;
  if (a !== void 0) attr.after = a;
  return attr;
}
function kindOfChildren(children) {
  let add = 0;
  let remove = 0;
  let change = 0;
  for (const c of children) {
    if (c.kind === "add") add++;
    else if (c.kind === "remove") remove++;
    else if (c.kind === "change") change++;
  }
  if (!add && !remove && !change) return "same";
  return "change";
}
function leaves(v, path, kind, sens, forces, unk) {
  const out = [];
  let entries;
  if (Array.isArray(v)) {
    const n = Math.max(v.length, Array.isArray(unk) ? unk.length : 0);
    entries = [];
    for (let i = 0; i < n; i++) entries.push([i, v[i]]);
  } else {
    const keys = new Set(Object.keys(v));
    if (isObj(unk)) for (const k of Object.keys(unk)) keys.add(k);
    entries = [...keys].sort().map((k) => [k, v[k]]);
  }
  for (const [k, x] of entries) {
    const p = joinPath(path, k);
    const u = at(unk, k);
    const attr = { key: typeof k === "number" ? `[${k}]` : k, path: p, kind: x === null && u !== true ? "same" : kind };
    const s = at(sens, k);
    if (s === true) {
      if (kind === "add") attr.afterSensitive = true;
      else attr.beforeSensitive = true;
    }
    if (forces.has(p)) attr.forcesReplacement = true;
    if (u === true) {
      attr.afterUnknown = true;
      attr.kind = "add";
    } else if (x !== null && typeof x === "object") attr.children = leaves(x, p, kind, s, forces, u);
    else if (x === void 0 && (isObj(u) || Array.isArray(u))) attr.children = leaves(Array.isArray(u) ? [] : {}, p, kind, s, forces, u);
    else if (typeof x === "string" && s !== true) {
      const parsed = parseEncodedJson(x);
      if (parsed !== void 0) {
        attr.children = leaves(parsed, p, kind, void 0, forces);
        attr.encoded = "json";
      }
    }
    if (x !== void 0) {
      if (kind === "add") attr.after = x;
      else attr.before = x;
    }
    out.push(attr);
  }
  return out;
}
function countLeaves(attrs) {
  const n = { add: 0, change: 0, remove: 0, same: 0 };
  const walk = (list) => {
    for (const a of list) {
      if (a.children && a.children.length) walk(a.children);
      else if (a.kind === "add") n.add++;
      else if (a.kind === "change") n.change++;
      else if (a.kind === "remove") n.remove++;
      else n.same++;
    }
  };
  walk(attrs);
  return n;
}
function forcedPaths(attrs) {
  const out = [];
  const walk = (list) => {
    for (const a of list) {
      if (a.forcesReplacement) out.push(a.path);
      if (a.children) walk(a.children);
    }
  };
  walk(attrs);
  return out;
}
function maskAttrs(attrs, revealed) {
  const mask = (a, parentB, parentA, parentShown) => {
    const sb = parentB || !!a.beforeSensitive;
    const sa = parentA || !!a.afterSensitive;
    const show = parentShown || (revealed?.has(a.path) ?? false);
    const out = { ...a };
    let hidB = false;
    let hidA = false;
    if (sb && !show && out.before !== void 0) {
      delete out.before;
      out.maskedBefore = true;
      hidB = true;
    }
    if (sa && !show && out.after !== void 0) {
      delete out.after;
      out.maskedAfter = true;
      hidA = true;
    }
    if (a.children) {
      out.children = a.children.map((c) => {
        const m = mask(c, sb, sa, show);
        hidB ||= m.hidB;
        hidA ||= m.hidA;
        return m.out;
      });
      if (hidB) delete out.before;
      if (hidA) delete out.after;
    }
    return { out, hidB, hidA };
  };
  return attrs.map((a) => mask(a, false, false, false).out);
}
function attrAt(attrs, path) {
  for (const a of attrs) {
    if (a.path === path) return a;
    if (a.children && (path.startsWith(a.path + ".") || path.startsWith(a.path + "["))) {
      const found = attrAt(a.children, path);
      if (found) return found;
    }
  }
  return void 0;
}

// vendor/terraform-plan-viewer/src/core/json.ts
var PlanJsonError = class extends Error {
};
var str = (v) => typeof v === "string" ? v : void 0;
function isPlanJson(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const o = v;
  if (typeof o.format_version !== "string") return false;
  return Array.isArray(o.resource_changes) || Array.isArray(o.resource_drift) || !!(o.planned_values && typeof o.planned_values === "object") || !!(o.output_changes && typeof o.output_changes === "object");
}
function describeJson(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return "not a JSON object";
  const o = v;
  if (typeof o.format_version === "string" && o.values && !o.resource_changes) return "a Terraform state file (`terraform show -json` without a plan), not a plan";
  if (o.version && o.resources && o.lineage) return "a Terraform state file (terraform.tfstate), not a plan";
  if (o.provider_schemas) return "provider schemas, not a plan";
  if (typeof o.format_version !== "string") return "JSON without a `format_version`";
  return "JSON without `resource_changes`";
}
function actionOf(actions, previousAddress, importing) {
  const a = actions.map((x) => String(x));
  const has = (x) => a.includes(x);
  if (has("delete") && has("create")) return { action: "replace", order: a.indexOf("create") < a.indexOf("delete") ? "create-delete" : "delete-create" };
  if (has("forget") && !has("create")) return { action: "forget" };
  if (has("create")) return { action: "create" };
  if (has("delete")) return { action: "delete" };
  if (has("update")) return { action: "update" };
  if (has("read")) return { action: "read" };
  if (has("no-op") || a.length === 0) {
    if (importing) return { action: "import" };
    if (previousAddress) return { action: "move" };
    return { action: "no-op" };
  }
  return { action: "update" };
}
function readResourceChange(raw, i) {
  const address = str(raw.address) ?? `#${i}`;
  const change = raw.change ?? {};
  const actions = Array.isArray(change.actions) ? change.actions.map((x) => String(x)) : [];
  const previousAddress = str(raw.previous_address);
  let importId;
  let importIdUnknown = false;
  if (change.importing && typeof change.importing === "object") {
    importId = str(change.importing.id) ?? "";
    if (change.importing.unknown === true || importId === "") importIdUnknown = importId === "";
  }
  const { action, order } = actionOf(actions, previousAddress, importId !== void 0);
  const split = splitAddress(address);
  const parsed = parseResourceAddress(split.resource);
  const replacePaths = Array.isArray(change.replace_paths) ? change.replace_paths.filter(Array.isArray).map((p) => p.map((k) => typeof k === "number" ? k : String(k))) : void 0;
  const forget = action === "forget";
  const attrs = diffChange({
    before: change.before ?? void 0,
    after: forget ? change.before ?? void 0 : change.after ?? void 0,
    afterUnknown: forget ? void 0 : change.after_unknown,
    beforeSensitive: change.before_sensitive,
    afterSensitive: forget ? change.before_sensitive : change.after_sensitive,
    replacePaths
  });
  const n = countLeaves(attrs);
  const rc = {
    address,
    module: str(raw.module_address) ?? split.module,
    mode: raw.mode === "data" ? "data" : "managed",
    type: str(raw.type) ?? parsed.type,
    name: str(raw.name) ?? parsed.name,
    action,
    actions,
    attrs,
    forces: forcedPaths(attrs),
    changedKeys: attrs.filter((a) => a.kind !== "same").map((a) => a.key),
    n
  };
  if (order) rc.replaceOrder = order;
  if (previousAddress) rc.previousAddress = previousAddress;
  const index = raw.index !== void 0 && raw.index !== null ? raw.index : parsed.index;
  if (typeof index === "string" || typeof index === "number") rc.index = index;
  if (typeof raw.deposed === "string") rc.deposed = raw.deposed;
  if (typeof raw.action_reason === "string") rc.reason = raw.action_reason;
  if (importId !== void 0) {
    rc.importId = importId;
    if (importIdUnknown) rc.importIdUnknown = true;
  }
  if (typeof raw.provider_name === "string") rc.providerName = raw.provider_name;
  return rc;
}
function readOutputs(raw) {
  if (!raw || typeof raw !== "object") return [];
  const out = [];
  for (const [name, v] of Object.entries(raw)) {
    if (!v || typeof v !== "object") continue;
    const actions = Array.isArray(v.actions) ? v.actions.map(String) : [];
    const action = actions.includes("create") ? "create" : actions.includes("delete") ? "delete" : actions.includes("update") ? "update" : "no-op";
    const o = { name, action };
    if (v.before !== void 0 && v.before !== null) o.before = v.before;
    else if (v.before === null && action !== "create") o.before = null;
    if (v.after !== void 0 && v.after !== null) o.after = v.after;
    else if (v.after === null && action !== "delete" && v.after_unknown !== true) o.after = null;
    if (v.after_unknown === true) o.afterUnknown = true;
    else if (anyTrue(v.after_unknown) && action !== "delete") {
      o.after = withUnknownParts(v.after ?? void 0, v.after_unknown);
      o.afterPartlyUnknown = true;
    }
    if (anyTrue(v.before_sensitive)) o.beforeSensitive = true;
    if (anyTrue(v.after_sensitive)) o.afterSensitive = true;
    out.push(o);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}
function readChecks(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const c of raw) {
    if (!c || typeof c !== "object") continue;
    const addr = c.address ?? {};
    const instances = [];
    for (const inst of Array.isArray(c.instances) ? c.instances : []) {
      const ia = inst.address ?? {};
      instances.push({
        address: str(ia.to_display) ?? str(addr.to_display) ?? "",
        status: statusOf(inst.status),
        problems: (Array.isArray(inst.problems) ? inst.problems : []).map((p) => str(p?.message) ?? "").filter(Boolean)
      });
    }
    out.push({ address: str(addr.to_display) ?? "", kind: str(addr.kind) ?? "check", status: statusOf(c.status), instances });
  }
  return out;
}
var statusOf = (s) => s === "pass" || s === "fail" || s === "error" ? s : "unknown";
function flavorOf(doc, resources) {
  const names = [];
  const cfg = doc.configuration;
  if (cfg?.provider_config && typeof cfg.provider_config === "object") {
    for (const p of Object.values(cfg.provider_config)) if (typeof p?.full_name === "string") names.push(p.full_name);
  }
  for (const r of resources) if (r.providerName) names.push(r.providerName);
  if (names.some((n) => n.includes("registry.opentofu.org"))) return "opentofu";
  if (names.some((n) => n.includes("registry.terraform.io"))) return "terraform";
  const v = str(doc.terraform_version);
  const m = v && /^(\d+)\.(\d+)/.exec(v);
  if (m && (Number(m[1]) === 0 || Number(m[1]) === 1 && Number(m[2]) < 6)) return "terraform";
  return "unknown";
}
function readPlanJson(doc, t0 = Date.now()) {
  if (!isPlanJson(doc)) throw new PlanJsonError(`This is ${describeJson(doc)}.`);
  const raw = Array.isArray(doc.resource_changes) ? doc.resource_changes : [];
  const resources = raw.map((r, i) => readResourceChange(r, i));
  const drift = (Array.isArray(doc.resource_drift) ? doc.resource_drift : []).map((r, i) => readResourceChange(r, i));
  const outputs = readOutputs(doc.output_changes);
  const checks = readChecks(doc.checks);
  const relevantAttributes = (Array.isArray(doc.relevant_attributes) ? doc.relevant_attributes : []).filter((r) => r && typeof r.resource === "string").map((r) => ({ resource: r.resource, attribute: Array.isArray(r.attribute) ? r.attribute.map((k) => typeof k === "number" ? k : String(k)) : [] }));
  let variables;
  if (doc.variables && typeof doc.variables === "object") {
    variables = {};
    for (const [k, v] of Object.entries(doc.variables)) if (v && typeof v === "object" && "value" in v) variables[k] = v.value;
  }
  const diagnostics = [];
  if (doc.errored === true) diagnostics.push({ severity: "error", summary: "The plan failed part way through. What is shown is what Terraform had planned before the error; the real plan may differ." });
  const plan = {
    source: "json",
    flavor: flavorOf(doc, [...resources, ...drift]),
    formatVersion: str(doc.format_version),
    terraformVersion: str(doc.terraform_version),
    timestamp: str(doc.timestamp),
    resources,
    drift,
    outputs,
    checks,
    relevantAttributes,
    variables,
    diagnostics,
    unparsed: [],
    notes: [],
    counts: countPlan(resources, drift, outputs),
    ms: 0
  };
  for (const r of resources)
    if (r.actions.includes("create") && r.actions.includes("forget")) plan.notes.push(`${r.address} is created anew; the object it replaces is only removed from the state, not destroyed.`);
  if (doc.errored === true) plan.errored = true;
  if (typeof doc.complete === "boolean") plan.complete = doc.complete;
  if (typeof doc.applyable === "boolean") plan.applyable = doc.applyable;
  plan.ms = Date.now() - t0;
  return plan;
}
var sourceText = (() => {
  let ok = false;
  try {
    JSON.parse("1", (_k, v, ctx) => (ok = typeof ctx?.source === "string", v));
  } catch {
  }
  return ok;
})();
var LONG_INT = /[[:,]\s*-?\d{16}/;
function keepBigInts(_k, v, ctx) {
  if (typeof v === "number" && !Number.isSafeInteger(v) && ctx?.source && /^-?\d+$/.test(ctx.source)) return ctx.source;
  return v;
}
function parsePlanJson(text) {
  const t0 = Date.now();
  let doc;
  try {
    doc = sourceText && LONG_INT.test(text) ? JSON.parse(text, keepBigInts) : JSON.parse(text);
  } catch (e) {
    throw new PlanJsonError(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  return readPlanJson(doc, t0);
}

// vendor/terraform-plan-viewer/src/core/ansi.ts
var CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
var OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
var OTHER_ESC = /\x1b[@-Z\\-_]/g;
var BARE_SGR = /\[(?:\d{1,3}(?:;\d{1,3})*)?m(?!\])/g;
var BARE_RESET = /\[0?m(?!\])/g;
var QUOTED = /"(?:[^"\\\n]|\\.)*"/g;
function stripBare(line) {
  if (!line.includes("[")) return line;
  let out = "";
  let last = 0;
  for (const m of line.matchAll(QUOTED)) {
    out += line.slice(last, m.index).replace(BARE_SGR, "") + m[0];
    last = m.index + m[0].length;
  }
  return out + line.slice(last).replace(BARE_SGR, "");
}
var LEAD_SGR = /^\[(?:\d{1,3}(?:;\d{1,3})*)?m/;
var TRAIL_SGR = /(?:\[(?:\d{1,3}(?:;\d{1,3})*)?m)+$/;
var HEREDOC_OPEN = /<<-?([A-Za-z_][A-Za-z0-9_]*)\s*$/;
function stripHeredocLine(line) {
  let out = "";
  let i = 0;
  let coloured = false;
  for (; ; ) {
    const ws = /^\s+/.exec(line.slice(i));
    if (ws) {
      out += ws[0];
      i += ws[0].length;
      continue;
    }
    const sgr = LEAD_SGR.exec(line.slice(i));
    if (sgr) {
      i += sgr[0].length;
      coloured = true;
      continue;
    }
    if (coloured && /^[-+~]/.test(line.slice(i)) && LEAD_SGR.test(line.slice(i + 1))) {
      out += line[i];
      i++;
      continue;
    }
    break;
  }
  const rest = line.slice(i);
  return out + (coloured ? rest.replace(TRAIL_SGR, "") : rest);
}
function stripBareLines(lines) {
  const out = [];
  let marker;
  for (const line of lines) {
    if (marker !== void 0) {
      const lead = stripHeredocLine(line);
      const t = lead.trimStart();
      if (t.startsWith(marker) && /^\s*(?:$|,|->|#)/.test(stripBare(t.slice(marker.length)))) {
        marker = void 0;
        out.push(stripBare(line));
      } else out.push(lead);
      continue;
    }
    const s = stripBare(line);
    const open = HEREDOC_OPEN.exec(s);
    if (open) marker = open[1];
    out.push(s);
  }
  return out;
}
var GITHUB_TS = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z ?/;
var BRACKET_TS = /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?\] ?/;
var AZURE = /^##\[(?:section|group|endgroup|debug|command|warning|error)\]/;
var GITLAB_SECTION = /section_(?:start|end):\d+:[\w-]+(?:\[[^\]]*\])?/g;
function cleanLog(input) {
  const notes = [];
  let text = input;
  if (/\x1b/.test(text)) {
    text = text.replace(OSC, "").replace(CSI, "").replace(OTHER_ESC, "");
    notes.push("colour codes removed");
  } else {
    const resets = text.match(BARE_RESET);
    if (resets && resets.length >= 3) {
      text = stripBareLines(text.split("\n")).join("\n");
      notes.push("colour codes (without their escape byte) removed");
    }
  }
  if (text.includes("\r")) text = text.replace(/\r\n?/g, "\n");
  if (GITLAB_SECTION.test(text)) {
    text = text.replace(GITLAB_SECTION, "");
    notes.push("GitLab section markers removed");
  }
  GITLAB_SECTION.lastIndex = 0;
  const lines = text.split("\n");
  let github = 0;
  let bracket = 0;
  let azure = 0;
  let markdown = 0;
  const out = [];
  for (let line of lines) {
    if (GITHUB_TS.test(line)) {
      line = line.replace(GITHUB_TS, "");
      github++;
    } else if (BRACKET_TS.test(line)) {
      line = line.replace(BRACKET_TS, "");
      bracket++;
    }
    if (AZURE.test(line)) {
      azure++;
      continue;
    }
    const margin = !/^\s/.test(line);
    if (margin && line.startsWith("```")) {
      markdown++;
      continue;
    }
    if (margin && /^<\/?(?:details|summary)\b/i.test(line)) {
      const stripped = line.replace(/<summary\b[^>]*>.*?<\/summary>/gi, "").replace(/<\/?(?:details|summary)\b[^>]*>/gi, "");
      markdown++;
      if (!stripped.trim()) continue;
      line = stripped;
    }
    out.push(line.trimEnd());
  }
  if (github) notes.push("GitHub Actions timestamps removed");
  if (bracket) notes.push("timestamps removed");
  if (azure) notes.push("Azure Pipelines markers removed");
  if (markdown) notes.push("Markdown fences and details tags removed");
  return { text: out.join("\n"), notes };
}

// vendor/terraform-plan-viewer/src/core/text.ts
var SYMS = ["-/+", "+/-", "<=", "+", "-", "~", "."];
function splitLine(raw, n) {
  const indent = raw.length - raw.trimStart().length;
  const t = raw.trim();
  for (const s of SYMS) {
    if (t.startsWith(s + " ") || t === s) return { n, indent, sym: s, text: t.slice(s.length).trimStart(), raw };
  }
  return { n, indent, sym: "", text: t, raw };
}
var UNKNOWN = "(known after apply)";
var SENSITIVE = /^\(sensitive(?: value)?\)/;
function unquote(s) {
  if (s[0] !== '"') return void 0;
  let out = "";
  for (let i = 1; i < s.length; i++) {
    const c = s[i];
    if (c === '"') return { value: out, end: i + 1 };
    if (c !== "\\") {
      out += c;
      continue;
    }
    const e = s[++i];
    switch (e) {
      case "n":
        out += "\n";
        break;
      case "t":
        out += "	";
        break;
      case "r":
        out += "\r";
        break;
      case "a":
        out += "\x07";
        break;
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "v":
        out += "\v";
        break;
      case "x": {
        const h = s.slice(i + 1, i + 3);
        if (/^[0-9a-fA-F]{2}$/.test(h)) {
          out += String.fromCharCode(parseInt(h, 16));
          i += 2;
        } else out += "x";
        break;
      }
      case "u":
      case "U": {
        const len = e === "u" ? 4 : 8;
        const h = s.slice(i + 1, i + 1 + len);
        if (new RegExp(`^[0-9a-fA-F]{${len}}$`).test(h)) {
          out += String.fromCodePoint(parseInt(h, 16));
          i += len;
        } else out += e;
        break;
      }
      case void 0:
        return void 0;
      default:
        out += e;
    }
  }
  return void 0;
}
var NUMBER = /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?(?=$|[,\s#)\]}])/;
function readToken(s) {
  s = s.trimStart();
  if (s.startsWith(UNKNOWN)) return { tok: { unknown: true }, rest: s.slice(UNKNOWN.length) };
  const sm = SENSITIVE.exec(s);
  if (sm) return { tok: { sensitive: true }, rest: s.slice(sm[0].length) };
  if (s[0] === '"') {
    const q = unquote(s);
    if (q) return { tok: { value: q.value }, rest: s.slice(q.end) };
    return { tok: { raw: s }, rest: "" };
  }
  if (s[0] === "{") return { tok: { open: "{" }, rest: s.slice(1) };
  if (s[0] === "[") return { tok: { open: "[" }, rest: s.slice(1) };
  if (s.startsWith("jsonencode(")) return { tok: { open: "json" }, rest: s.slice("jsonencode(".length) };
  const hd = /^<<-?([A-Za-z_][A-Za-z0-9_]*)/.exec(s);
  if (hd) return { tok: { open: "heredoc", heredoc: hd[1] }, rest: s.slice(hd[0].length) };
  if (/^null(?=$|[,\s#)\]}])/.test(s)) return { tok: { value: null }, rest: s.slice(4) };
  if (/^true(?=$|[,\s#)\]}])/.test(s)) return { tok: { value: true }, rest: s.slice(4) };
  if (/^false(?=$|[,\s#)\]}])/.test(s)) return { tok: { value: false }, rest: s.slice(5) };
  const nm = NUMBER.exec(s);
  if (nm) {
    const n = Number(nm[0]);
    return { tok: { value: !Number.isSafeInteger(n) && /^-?\d+$/.test(nm[0]) ? nm[0] : n }, rest: s.slice(nm[0].length) };
  }
  const end = Math.min(...[s.indexOf(" -> "), s.indexOf(" #")].filter((i) => i >= 0), s.length);
  return { tok: { raw: s.slice(0, end).replace(/,$/, "") }, rest: s.slice(end) };
}
function readExpr(s) {
  const first = readToken(s);
  let rest = first.rest.trimStart();
  const e = { before: first.tok, arrow: false, forces: false, trailing: "" };
  if (rest.startsWith("->")) {
    const second = readToken(rest.slice(2));
    e.after = second.tok;
    e.arrow = true;
    rest = second.rest.trimStart();
  }
  if (rest.startsWith(",")) rest = rest.slice(1).trimStart();
  if (rest.startsWith("#")) {
    const c = rest.slice(1).trim();
    if (/^forces replacement$/.test(c)) e.forces = true;
    else e.comment = c;
    rest = "";
  }
  e.trailing = rest;
  return e;
}
function readCloser(text) {
  const char = text[0];
  if (char !== "}" && char !== "]" && char !== ")") return void 0;
  const tail = readSuffix(text.slice(1));
  if (!tail) return void 0;
  return { char, ...tail };
}
function readSuffix(rest) {
  let s = rest.trimStart();
  if (s.startsWith(",")) s = s.slice(1).trimStart();
  let toNull = false;
  let toUnknown = false;
  if (s.startsWith("->")) {
    s = s.slice(2).trimStart();
    if (s.startsWith("null")) {
      toNull = true;
      s = s.slice(4);
    } else if (s.startsWith(UNKNOWN)) {
      toUnknown = true;
      s = s.slice(UNKNOWN.length);
    } else return void 0;
    s = s.trimStart();
    if (s.startsWith(",")) s = s.slice(1).trimStart();
  }
  let forces = false;
  if (s.startsWith("#")) {
    if (s.slice(1).trim() !== "forces replacement") return void 0;
    forces = true;
    s = "";
  }
  if (s.trim() !== "") return void 0;
  return { toNull, toUnknown, forces };
}
var HIDDEN = /^#\s*\((\d+) unchanged (attribute|attributes|element|elements|block|blocks) hidden\)$/;
var HEADERS = [
  [/^(.+?) is tainted, so must be replaced$/, () => ({ action: "replace", reason: "replace_because_tainted" })],
  [/^(.+?) will be replaced, as requested$/, () => ({ action: "replace", reason: "replace_by_request" })],
  [/^(.+?) will be replaced due to changes in replace_triggered_by$/, () => ({ action: "replace", reason: "replace_by_triggers" })],
  [/^(.+?) will be created$/, () => ({ action: "create" })],
  [/^(.+?) will be updated in-place$/, () => ({ action: "update" })],
  [/^(.+?) will be destroyed$/, () => ({ action: "delete" })],
  [/^(.+?) must be replaced$/, () => ({ action: "replace" })],
  [/^(.+?) will be read during apply$/, () => ({ action: "read" })],
  [/^(.+?) has moved to (.+)$/, (m) => ({ action: "move", previousAddress: m[1] })],
  [/^(.+?) will be imported$/, () => ({ action: "import" })],
  [/^(.+?) will be removed from the (?:Terraform|OpenTofu) state but will not be destroyed$/, () => ({ action: "forget" })],
  [/^(.+?) will no longer be managed by (?:Terraform|OpenTofu), but will not be destroyed$/, () => ({ action: "forget" })],
  [/^(.+?) has been deleted$/, () => ({ action: "delete", drift: "delete" })],
  [/^(.+?) has (?:been )?changed$/, () => ({ action: "update", drift: "update" })]
];
var REASONS = [
  [/key \[.*\] is not in for_each map/, "delete_because_each_key"],
  [/index \[\d+\] is out of range for count/, "delete_because_count_index"],
  // A module address alone (`module.app`, `module.a["x"].module.b[0]`); a resource inside a
  // module that is still there is the no_resource_config case below.
  [/\bmodule\.[^ .[]+(?:\[[^\]]*\])?(?:\.module\.[^ .[]+(?:\[[^\]]*\])?)* is not in configuration/, "delete_because_no_module"],
  [/\bis not in configuration/, "delete_because_no_resource_config"],
  [/wrong repetition mode|repetition/, "delete_because_wrong_repetition"],
  [/config refers to values not yet known/, "read_because_config_unknown"],
  [/depends on a resource or a module with changes pending/, "read_because_dependency_pending"],
  [/config will be reloaded to verify a check block/, "read_because_check_nested"],
  [/moved block|no move target/, "delete_because_no_move_target"]
];
var NOISE = /^(?:[\w.\-\[\]"]+: (?:Refreshing state|Reading|Read complete|Preparing import|Drift detected|Still reading)|Acquiring state lock|Releasing state lock|Running plan in|Waiting for|Preparing the remote plan|To perform exactly these actions|Saved the plan to|Note: You didn't use the -out option|─+$|Initializing|Terraform v|OpenTofu v|on [\w./-]+ line \d+|\$ |\+ |Running |Executing|Copying|Starting|Finished|Done\b|Using previously-installed|Installing|Downloading|Preparing|Initializing the backend|Initializing provider plugins|Initializing modules|Success!|Terraform has been successfully|OpenTofu has been successfully|Changes to Outputs:|OpenTofu used the selected providers|Terraform used the selected providers|plan\. Resource actions are indicated|\+ create|~ update in-place|- destroy|-\/\+ destroy and then create replacement|\+\/- create replacement and then destroy|<= read \(data resources\)|\. forget|OpenTofu will perform the following actions:|Terraform will perform the following actions:)/;
function parsePlanText(input) {
  const t0 = Date.now();
  const cleaned = cleanLog(input);
  const lines = cleaned.text.split("\n").map((raw, i2) => splitLine(raw, i2 + 1));
  const plan = {
    source: "text",
    flavor: /\bOpenTofu\b/.test(cleaned.text) ? "opentofu" : /\bTerraform\b/.test(cleaned.text) ? "terraform" : "unknown",
    resources: [],
    drift: [],
    outputs: [],
    checks: [],
    relevantAttributes: [],
    diagnostics: [],
    unparsed: [],
    notes: cleaned.notes,
    counts: countPlan([], [], []),
    ms: 0
  };
  const vm = /\b(?:Terraform|OpenTofu) v(\d+\.\d+\.\d+(?:-[\w.]+)?)/.exec(cleaned.text);
  if (vm) plan.terraformVersion = vm[1];
  let i = 0;
  let section = "plan";
  let pending;
  let sawPlanOrNoChanges = false;
  const unparsed = (l) => {
    if (l.text) plan.unparsed.push({ line: l.n, text: l.raw.trim() });
  };
  while (i < lines.length) {
    const l = lines[i];
    const t = l.text;
    if (!t) {
      i++;
      continue;
    }
    if (/Objects have changed outside of (?:Terraform|OpenTofu)/.test(t)) {
      section = "drift";
      i++;
      continue;
    }
    if (/^(?:Terraform|OpenTofu) will perform the following actions:/.test(t) || /^(?:Terraform|OpenTofu) used the selected providers/.test(t)) {
      section = "plan";
      i++;
      continue;
    }
    const planLine = /^Plan: (.+)$/.exec(t);
    if (planLine && l.sym === "") {
      plan.planLine = t;
      sawPlanOrNoChanges = true;
      i++;
      continue;
    }
    if (/^No changes\. (?:Your infrastructure (?:still )?matches the configuration|No objects need to be destroyed)/.test(t)) {
      plan.planLine = t;
      sawPlanOrNoChanges = true;
      i++;
      continue;
    }
    if (/^Changes to Outputs:/.test(t)) {
      i = readOutputs2(lines, i + 1, plan);
      continue;
    }
    const diag = /^(?:│\s*)?(Warning|Error):\s*(.+)$/.exec(t);
    if (diag && l.sym === "") {
      i = readDiagnostic(lines, i, plan, diag[1] === "Error" ? "error" : "warning", diag[2]);
      continue;
    }
    if (l.sym === "" && t.startsWith("# ")) {
      const body = t.slice(2).trim();
      const header = matchHeader(body);
      if (header) {
        pending = header;
        i++;
        while (i < lines.length && lines[i].sym === "" && /^# \(/.test(lines[i].text)) {
          applyReason(pending, lines[i].text.slice(2).trim());
          i++;
        }
        continue;
      }
      if (/^# \(/.test(t) && pending) {
        applyReason(pending, t.slice(2).trim());
        i++;
        continue;
      }
      if (/^# /.test(t) && /\b(will be|must be|has moved|has been|is tainted)\b/.test(t)) {
        plan.unparsed.push({ line: l.n, text: l.raw.trim() });
        plan.notes.push(`Line ${l.n} looks like a resource header this version doesn't know: ${body}`);
      }
      i++;
      continue;
    }
    const res = /^(resource|data) "([^"]+)" "([^"]+)" \{\s*(#.*)?$/.exec(t);
    if (res) {
      const rc = startResource(res, l.sym, pending);
      pending = void 0;
      i = readBody(lines, i + 1, rc, plan);
      finishResource(rc);
      if (section === "drift" || rc.drift) plan.drift.push(rc.rc);
      else plan.resources.push(rc.rc);
      continue;
    }
    if (l.sym !== "" && !NOISE.test(l.raw.trim())) unparsed(l);
    i++;
  }
  plan.counts = countPlan(plan.resources, plan.drift, plan.outputs);
  if (!sawPlanOrNoChanges && plan.resources.length === 0 && plan.drift.length === 0 && plan.outputs.length === 0) {
    plan.notes.push('No plan was found in the text: no "Plan:" line, no "No changes." line and no resource changes.');
  }
  if (plan.planLine) checkPlanLine(plan);
  if (plan.unparsed.length) plan.notes.push(`${plan.unparsed.length} line${plan.unparsed.length === 1 ? "" : "s"} could not be read; see "Could not read" below.`);
  plan.ms = Date.now() - t0;
  return plan;
}
function matchHeader(body) {
  for (const [re, make] of HEADERS) {
    const m = re.exec(body);
    if (!m) continue;
    let address = m[1];
    const partial = make(m);
    const out = { ...partial, address };
    if (partial.action === "move") out.address = m[2];
    const dep = /^(.+?) \(deposed object ([0-9a-f]+)\)$/.exec(out.address);
    if (dep) {
      out.address = dep[1];
      out.deposed = dep[2];
      address = dep[1];
    }
    return out;
  }
  return void 0;
}
function applyReason(p, text) {
  const imp = /^\(imported from "(.*)"\)$/.exec(text);
  if (imp) {
    p.importId = unquote(`"${imp[1]}"`)?.value ?? imp[1];
    return;
  }
  const mv = /^\(moved from (.+)\)$/.exec(text);
  if (mv) {
    p.previousAddress = mv[1];
    return;
  }
  const inner = text.replace(/^\(/, "").replace(/\)$/, "").replace(/^because /, "");
  for (const [re, code] of REASONS) {
    if (re.test(inner)) {
      p.reason = code;
      return;
    }
  }
  p.reason = inner;
}
function startResource(res, sym, pending) {
  const mode = res[1] === "data" ? "data" : "managed";
  const type = res[2];
  const name = res[3];
  let action = pending?.action ?? symAction(sym, mode);
  let replaceOrder;
  if (sym === "-/+") replaceOrder = "delete-create";
  else if (sym === "+/-") replaceOrder = "create-delete";
  if (action === "replace" && !replaceOrder) replaceOrder = "delete-create";
  if (sym === "." && !pending) action = "forget";
  const address = pending?.address ?? `${mode === "data" ? "data." : ""}${type}.${name}`;
  const split = splitAddress(address);
  const parsed = parseResourceAddress(split.resource);
  const rc = {
    address,
    module: split.module,
    mode,
    type,
    name,
    action,
    actions: actionsOf(action, replaceOrder),
    attrs: [],
    forces: [],
    changedKeys: [],
    n: { add: 0, change: 0, remove: 0, same: 0 }
  };
  if (replaceOrder) rc.replaceOrder = replaceOrder;
  if (parsed.index !== void 0) rc.index = parsed.index;
  if (pending?.previousAddress) rc.previousAddress = pending.previousAddress;
  if (pending?.reason) rc.reason = pending.reason;
  if (pending?.importId !== void 0) rc.importId = pending.importId;
  if (pending?.deposed) rc.deposed = pending.deposed;
  return { rc, drift: pending?.drift };
}
function symAction(sym, mode) {
  switch (sym) {
    case "+":
      return "create";
    case "-":
      return "delete";
    case "~":
      return "update";
    case "-/+":
    case "+/-":
      return "replace";
    case "<=":
      return "read";
    case ".":
      return "forget";
    default:
      return mode === "data" ? "read" : "no-op";
  }
}
function actionsOf(action, order) {
  switch (action) {
    case "replace":
      return order === "create-delete" ? ["create", "delete"] : ["delete", "create"];
    case "move":
    case "import":
      return ["no-op"];
    default:
      return [action];
  }
}
function finishResource(b) {
  const rc = b.rc;
  indexRepeatedBlocks(rc.attrs);
  rc.n = countLeaves(rc.attrs);
  rc.forces = forcedPaths(rc.attrs);
  rc.changedKeys = [...new Set(rc.attrs.filter((a) => a.kind !== "same").map((a) => a.key))];
}
function indexRepeatedBlocks(attrs) {
  const seen = /* @__PURE__ */ new Map();
  for (const a of attrs) if (a.block) seen.set(a.key, (seen.get(a.key) ?? 0) + 1);
  const next = /* @__PURE__ */ new Map();
  for (const a of attrs) {
    if (a.block && (seen.get(a.key) ?? 0) > 1) {
      const n = next.get(a.key) ?? 0;
      next.set(a.key, n + 1);
      repath(a, a.path, `${a.path}[${n}]`);
    }
    if (a.children) indexRepeatedBlocks(a.children);
  }
}
function repath(a, from, to) {
  if (a.path === from || a.path.startsWith(from + ".") || a.path.startsWith(from + "[")) a.path = to + a.path.slice(from.length);
  for (const c of a.children ?? []) repath(c, from, to);
}
function readBody(lines, i, b, plan) {
  const rc = b.rc;
  const root = { key: "", path: "", kind: "same", children: [] };
  const stack = [{ attr: root, kind: "{", sym: "", bi: 0, ai: 0 }];
  const bad = [];
  const done = (next) => {
    rc.attrs = root.children;
    if (bad.length) {
      rc.unparsed = bad;
      for (const x of bad) plan.unparsed.push({ line: Number(x.split(":")[0]), text: x.slice(x.indexOf(":") + 2) });
    }
    return next;
  };
  while (i < lines.length) {
    const l = lines[i];
    const t = l.text;
    if (!t) {
      i++;
      continue;
    }
    const frame = stack[stack.length - 1];
    if ((l.sym !== "" || l.indent <= 4) && /^(?:resource|data) "[^"]+" "[^"]+" \{/.test(t)) {
      bad.push(`${l.n}: the block for ${rc.address} ends before its closing brace`);
      return done(i);
    }
    if (l.sym === "" && l.indent <= 2 && t.startsWith("# ") && matchHeader(t.slice(2).trim())) {
      bad.push(`${l.n}: the block for ${rc.address} ends before its closing brace`);
      return done(i);
    }
    const hid = HIDDEN.exec(t);
    if (hid && l.sym === "") {
      frame.attr.hidden = (frame.attr.hidden ?? 0) + Number(hid[1]);
      if (frame.kind === "[" && /^elements?$/.test(hid[2])) {
        frame.bi += Number(hid[1]);
        frame.ai += Number(hid[1]);
      }
      i++;
      continue;
    }
    const closer = readCloser(t);
    if (closer && (l.sym === "" || l.sym === "-" || l.sym === "+" || l.sym === "~")) {
      if (stack.length === 1) {
        return done(i + 1);
      }
      const f = stack.pop();
      if (f.kind === "json" && f.attr.children?.length === 1 && f.attr.children[0].key === "") {
        const inner = f.attr.children[0];
        f.attr.children = inner.children;
        if (inner.hidden) f.attr.hidden = inner.hidden;
        if (inner.forcesReplacement) f.attr.forcesReplacement = true;
        if (inner.kind !== "same" && f.attr.kind === "same") f.attr.kind = inner.kind;
        if (inner.afterUnknown) f.attr.afterUnknown = true;
      }
      if (closer.toNull) {
        f.attr.kind = "remove";
      } else if (closer.toUnknown) {
        f.attr.kind = "change";
        f.attr.afterUnknown = true;
        const v = treeValue(f.attr);
        if (v.before !== void 0) f.attr.before = f.kind === "json" && typeof v.before === "object" && v.before !== null ? JSON.stringify(v.before) : v.before;
        delete f.attr.children;
      }
      if (closer.forces) f.attr.forcesReplacement = true;
      if (f.kind === "json" && f.attr.children) f.attr.encoded = "json";
      settleContainer(f.attr);
      i++;
      continue;
    }
    if (l.sym === "" && t.startsWith("#")) {
      i++;
      continue;
    }
    const sym = l.sym || (frame.sym === "+" || frame.sym === "-" ? frame.sym : "");
    const kv = /^("(?:[^"\\]|\\.)*"|[A-Za-z_][\w.-]*)\s+=\s+(.*)$/.exec(t);
    const block = /^([A-Za-z_][\w-]*)(?:\s+"[^"]*")*\s*\{\s*(#.*)?$/.exec(t);
    let key;
    let rest;
    let isBlock = false;
    if (kv) {
      key = kv[1].startsWith('"') ? unquote(kv[1])?.value ?? kv[1] : kv[1];
      rest = kv[2];
    } else if (block && frame.kind !== "[") {
      key = block[1];
      rest = `{${block[2] ? " " + block[2] : ""}`;
      isBlock = true;
    } else if (frame.kind === "[" || frame.kind === "json") {
      key = "";
      rest = t;
    } else {
      bad.push(`${l.n}: ${l.raw.trim()}`);
      i++;
      continue;
    }
    const e = readExpr(rest);
    const inJson = frame.kind === "json" && !kv;
    let path = inJson ? frame.attr.path : joinPath(frame.attr.path, key);
    if (inJson) key = "";
    else if (frame.kind === "[") {
      const removed = sym === "-" && frame.sym !== "-";
      const k = removed || frame.sym === "-" ? frame.bi : frame.ai;
      key = `[${k}]`;
      path = removed ? `${frame.attr.path}[was ${k}]` : joinPath(frame.attr.path, k);
      if (sym !== "+") frame.bi++;
      if (sym !== "-") frame.ai++;
    }
    const attr = { key, path, kind: "same" };
    if (isBlock) attr.block = true;
    const tok = e.before;
    const emptyClose = tok?.open && tok.open !== "heredoc" ? readCloser(e.trailing) : void 0;
    if (tok?.open && emptyClose && (tok.open === "[" ? emptyClose.char === "]" : tok.open === "{" ? emptyClose.char === "}" : emptyClose.char === ")")) {
      const empty = tok.open === "[" ? [] : {};
      applyLeaf(attr, sym, { before: { value: empty }, after: emptyClose.toNull ? { value: null } : emptyClose.toUnknown ? { unknown: true } : void 0, arrow: emptyClose.toNull || emptyClose.toUnknown, forces: e.forces || emptyClose.forces, trailing: "" }, bad, l);
      if (emptyClose.toNull) {
        attr.kind = "remove";
        delete attr.after;
      }
      frame.attr.children.push(attr);
      i++;
      continue;
    }
    if (tok?.open) {
      stack.push({ attr, kind: tok.open === "heredoc" ? "{" : tok.open, sym, bi: 0, ai: 0 });
      frame.attr.children.push(attr);
      if (tok.open === "heredoc") {
        stack.pop();
        i = readHeredoc(lines, i + 1, tok.heredoc, sym, attr);
        if (e.forces) attr.forcesReplacement = true;
        continue;
      }
      attr.children = [];
      attr.kind = sym === "+" ? "add" : sym === "-" ? "remove" : sym === "~" ? "change" : "same";
      if (e.forces) attr.forcesReplacement = true;
      i++;
      continue;
    }
    applyLeaf(attr, sym, e, bad, l);
    frame.attr.children.push(attr);
    i++;
  }
  bad.push(`${lines[lines.length - 1]?.n ?? 0}: the block for ${rc.address} ends before its closing brace (truncated?)`);
  return done(i);
}
function applyLeaf(attr, sym, e, bad, l) {
  const b = e.before;
  const a = e.after;
  const val = (t) => t && "value" in t ? t.value : void 0;
  if (b?.raw !== void 0 || a?.raw !== void 0) bad.push(`${l.n}: ${l.raw.trim()}`);
  switch (sym) {
    case "+":
      attr.kind = "add";
      if (b?.unknown) attr.afterUnknown = true;
      else if (b?.sensitive) attr.afterSensitive = true;
      else attr.after = val(b);
      break;
    case "-":
      attr.kind = "remove";
      if (b?.sensitive) attr.beforeSensitive = true;
      else attr.before = val(b);
      break;
    case "~":
      attr.kind = "change";
      if (b?.sensitive && !e.arrow) {
        attr.beforeSensitive = true;
        attr.afterSensitive = true;
      } else {
        if (b?.sensitive) attr.beforeSensitive = true;
        else attr.before = val(b);
        if (a?.unknown) attr.afterUnknown = true;
        else if (a?.sensitive) attr.afterSensitive = true;
        else if (a) attr.after = val(a);
      }
      break;
    default:
      attr.kind = "same";
      if (b?.sensitive) {
        attr.beforeSensitive = true;
        attr.afterSensitive = true;
      } else if (b?.unknown) attr.afterUnknown = true;
      else {
        attr.before = val(b);
        attr.after = val(b);
      }
  }
  if (e.forces) attr.forcesReplacement = true;
  if (b?.raw !== void 0) attr.before = b.raw;
  if (a?.raw !== void 0) attr.after = a.raw;
}
function settleContainer(attr) {
  if (attr.kind !== "same" || !attr.children) return;
  const kinds = new Set(attr.children.map((c) => c.kind));
  if (kinds.size === 1 && !attr.hidden) {
    const k = [...kinds][0];
    if (k === "add" || k === "remove") attr.kind = k;
    else if (k === "change") attr.kind = "change";
  } else if (kinds.size > 1 || kinds.size === 1 && !kinds.has("same")) attr.kind = "change";
}
function readHeredoc(lines, i, marker, sym, attr) {
  const body = [];
  let end;
  while (i < lines.length) {
    const t = lines[i].raw.trim();
    if (t.startsWith(marker) && (end = readSuffix(t.slice(marker.length)))) break;
    body.push(lines[i].raw);
    i++;
  }
  const indents = body.filter((x) => x.trim()).map((x) => x.length - x.trimStart().length);
  const base = indents.length ? Math.min(...indents) : 0;
  if (sym === "~") {
    const before2 = [];
    const after2 = [];
    for (const raw of body) {
      const s = raw.slice(base);
      if (s.startsWith("- ") || s === "-") before2.push(s.slice(2));
      else if (s.startsWith("+ ") || s === "+") after2.push(s.slice(2));
      else {
        const u = s.startsWith("  ") ? s.slice(2) : s;
        const elided = /^#\s*\((\d+) unchanged lines? hidden\)$/.exec(u.trim());
        if (elided) {
          attr.hidden = (attr.hidden ?? 0) + Number(elided[1]);
          continue;
        }
        before2.push(u);
        after2.push(u);
      }
    }
    attr.kind = "change";
    attr.before = before2.join("\n");
    attr.after = after2.join("\n");
  } else {
    const text = body.map((raw) => raw.slice(base)).join("\n");
    attr.kind = sym === "+" ? "add" : sym === "-" ? "remove" : "same";
    if (sym !== "+") attr.before = text;
    if (sym !== "-") attr.after = text;
  }
  if (typeof attr.before === "string") attr.before += "\n";
  if (typeof attr.after === "string") attr.after += "\n";
  if (end?.toNull) {
    attr.kind = "remove";
    delete attr.after;
  } else if (end?.toUnknown) {
    attr.kind = "change";
    attr.afterUnknown = true;
    delete attr.after;
  }
  if (end?.forces) attr.forcesReplacement = true;
  return i + 1;
}
function readOutputs2(lines, i, plan) {
  const root = { key: "", path: "", kind: "same", children: [] };
  const fake = { rc: { address: "outputs", module: "", mode: "managed", type: "", name: "", action: "update", actions: [], attrs: [], forces: [], changedKeys: [], n: { add: 0, change: 0, remove: 0, same: 0 } } };
  const sub = [];
  let j = i;
  while (j < lines.length) {
    const l = lines[j];
    if (!l.text) {
      const next = lines[j + 1];
      if (!next || next.indent === 0) break;
      sub.push(l);
      j++;
      continue;
    }
    if (l.indent === 0 && !/^[}\])]/.test(l.text)) break;
    sub.push(l);
    j++;
  }
  sub.push({ n: 0, indent: 0, sym: "", text: "}", raw: "}" });
  readBody(sub, 0, fake, plan);
  void root;
  for (const a of fake.rc.attrs) {
    const o = { name: a.key, action: a.kind === "add" ? "create" : a.kind === "remove" ? "delete" : a.kind === "change" ? "update" : "no-op" };
    if (a.before !== void 0) o.before = a.before;
    if (a.after !== void 0) o.after = a.after;
    if (a.children && a.before === void 0 && a.after === void 0) {
      const v = treeValue(a, true);
      if (v.before !== void 0) o.before = v.before;
      if (v.after !== void 0) o.after = v.after;
      if (v.partlyUnknown && o.action !== "delete") o.afterPartlyUnknown = true;
    }
    if (a.afterUnknown) o.afterUnknown = true;
    if (a.beforeSensitive) o.beforeSensitive = true;
    if (a.afterSensitive) o.afterSensitive = true;
    plan.outputs.push(o);
  }
  return j;
}
function treeValue(a, markUnknown = false) {
  if (!a.children) return { before: a.before, after: markUnknown && a.afterUnknown && a.kind !== "remove" ? UNKNOWN_PART : a.after, partlyUnknown: markUnknown && a.afterUnknown && a.kind !== "remove" };
  const isList = a.children.every((c) => /^\[\d+\]$/.test(c.key));
  const before2 = isList ? [] : {};
  const after2 = isList ? [] : {};
  let hasB = false;
  let hasA = false;
  let partlyUnknown = false;
  for (const c of a.children) {
    const v = treeValue(c, markUnknown);
    if (v.partlyUnknown) partlyUnknown = true;
    if (v.before !== void 0 && c.kind !== "add") {
      hasB = true;
      if (Array.isArray(before2)) before2.push(v.before);
      else before2[c.key] = v.before;
    }
    if (v.after !== void 0 && c.kind !== "remove") {
      hasA = true;
      if (Array.isArray(after2)) after2.push(v.after);
      else after2[c.key] = v.after;
    }
  }
  return { before: hasB || a.kind === "remove" || a.kind === "change" || a.kind === "same" ? before2 : void 0, after: hasA || a.kind === "add" || a.kind === "change" || a.kind === "same" ? after2 : void 0, partlyUnknown };
}
function readDiagnostic(lines, i, plan, severity, summary) {
  const detail = [];
  i++;
  let blank = 0;
  while (i < lines.length) {
    const l = lines[i];
    const t = l.raw.replace(/^\s*│\s?/, "").replace(/^\s*╵\s*$/, "").trimEnd();
    if (/^\s*(?:│\s*)?(?:Warning|Error):/.test(l.raw) || /^Plan: /.test(l.text) || /^Changes to Outputs:/.test(l.text) || /^(?:Terraform|OpenTofu) will perform/.test(l.text)) break;
    if (!t.trim()) {
      blank++;
      if (blank >= 2 && detail.length) break;
      if (detail.length) detail.push("");
      i++;
      continue;
    }
    blank = 0;
    if (/^\s*╷\s*$/.test(l.raw)) {
      i++;
      continue;
    }
    detail.push(t.trim());
    i++;
  }
  while (detail.length && !detail[detail.length - 1]) detail.pop();
  const d = { severity, summary: summary.trim() };
  if (detail.length) d.detail = detail.join("\n");
  plan.diagnostics.push(d);
  return i;
}
function checkPlanLine(plan) {
  const m = plan.planLine && /^Plan: (.+)\.$/.exec(plan.planLine);
  if (!m) return;
  const said = {};
  for (const part of m[1].split(", ")) {
    const x = /^(\d+) to (\w+)$/.exec(part.trim());
    if (x) said[x[2]] = Number(x[1]);
  }
  const c = plan.counts;
  const have = { add: c.create + c.replace, change: c.update, destroy: c.delete + c.replace, import: c.import, forget: c.forget };
  const diff = [];
  for (const [k, v] of Object.entries(said)) if (k in have && have[k] !== v) diff.push(`${k}: the line says ${v}, ${have[k]} read`);
  if (diff.length) plan.notes.push(`The plan line and the resources read don't agree (${diff.join("; ")}): part of the text may be missing or unreadable.`);
}

// vendor/terraform-plan-viewer/src/core/detect.ts
var TEXT_MARKS = [
  /\b(?:Terraform|OpenTofu) will perform the following actions:/,
  /\b(?:Terraform|OpenTofu) used the selected providers to generate the following execution plan/,
  /^[ \t]*Plan: \d+ to (?:add|import)/m,
  /^[ \t]*No changes\. (?:Your infrastructure (?:still )?matches the configuration|No objects need to be destroyed)/m,
  /^[ \t]*# [\w.\-\[\]"]+ (?:will be (?:created|destroyed|updated in-place|replaced|read during apply|imported)|must be replaced|has moved to|is tainted, so must be replaced|will be removed from the (?:Terraform|OpenTofu) state)/m,
  /^[ \t]*Changes to Outputs:/m,
  /Objects have changed outside of (?:Terraform|OpenTofu)/
];
var DETECT_BYTES = 64 * 1024;
var DETECT_TEXT_BYTES = 4 * 1024 * 1024;
function looksLikePlanText(text, whole = false) {
  const head = !whole && text.length > DETECT_TEXT_BYTES ? text.slice(0, DETECT_TEXT_BYTES) : text;
  return TEXT_MARKS.some((re) => re.test(head));
}
function decodeText(bytes) {
  if (bytes.length >= 2 && bytes[0] === 255 && bytes[1] === 254) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes.length >= 2 && bytes[0] === 254 && bytes[1] === 255) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder().decode(bytes);
}
function looksLikePlanJson(text) {
  const head = text.length > DETECT_BYTES ? text.slice(0, DETECT_BYTES) : text;
  const t = head.trimStart();
  if (!t.startsWith("{")) return false;
  if (!/"format_version"\s*:\s*"/.test(head)) {
    return /"resource_changes"\s*:\s*\[/.test(head) || /"planned_values"\s*:\s*\{/.test(head);
  }
  return /"resource_changes"\s*:|"resource_drift"\s*:|"planned_values"\s*:|"output_changes"\s*:|"prior_state"\s*:|"configuration"\s*:/.test(head) || head.length < DETECT_BYTES;
}
function detectPlan(text, whole = false) {
  if (looksLikePlanJson(text)) return "json";
  if (looksLikePlanText(text, whole)) return "text";
  return void 0;
}
var ZIP = [80, 75, 3, 4];
function looksLikeBinaryPlan(bytes) {
  return bytes.length >= 4 && ZIP.every((b, i) => bytes[i] === b);
}

// vendor/terraform-plan-viewer/src/core/markdown.ts
function codeSpan(s) {
  const runs = s.match(/`+/g) ?? [];
  const n = Math.max(0, ...runs.map((r) => r.length)) + 1;
  const fence = "`".repeat(n);
  const pad = s.startsWith("`") || s.endsWith("`") ? " " : "";
  return `${fence}${pad}${s.replace(/\r?\n/g, " ")}${pad}${fence}`;
}
var mdText = (s) => s.replace(/[\\`*_{}[\]()#+!|<>]/g, "\\$&").replace(/\r?\n/g, " ");
var cell = (s) => s.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
function renderValue(v, max = 80) {
  if (v === void 0) return "";
  const s = typeof v === "string" ? JSON.stringify(v) : JSON.stringify(v);
  return s.length > max ? s.slice(0, max - 1) + "\u2026" : s;
}
function side(attr, which) {
  if (which === "after" && attr.afterUnknown) return "(known after apply)";
  if (which === "before" ? attr.beforeSensitive || attr.maskedBefore : attr.afterSensitive || attr.maskedAfter) return "(sensitive)";
  const v = attr[which];
  if (v === void 0) return "";
  return codeSpan(renderValue(v));
}
function changedLeaves(attrs) {
  const out = [];
  const walk = (list) => {
    for (const a of list) {
      if (a.kind === "same") continue;
      const sensitiveWhole = a.beforeSensitive || a.afterSensitive;
      if (a.children && a.children.length && !sensitiveWhole && !a.afterUnknown) walk(a.children);
      else out.push(a);
    }
  };
  walk(attrs);
  return out;
}
function isMultiline(a) {
  const lines = (v) => typeof v === "string" && v.includes("\n");
  return !a.beforeSensitive && !a.afterSensitive && !a.maskedBefore && !a.maskedAfter && (lines(a.before) || lines(a.after));
}
function attrTable(attrs) {
  const leaves2 = changedLeaves(attrs);
  if (!leaves2.length) return ["_No attribute changes shown._"];
  const lines = ["| Attribute | Before | After |", "| --- | --- | --- |"];
  const blocks = [];
  for (const a of leaves2) {
    const mark = a.forcesReplacement ? " (forces replacement)" : "";
    if (isMultiline(a) && a.afterUnknown && typeof a.before === "string") {
      lines.push(`| ${cell(codeSpan(a.path))}${mark} | _see below_ | (known after apply) |`);
      blocks.push(...currentBlock(a, a.before));
      continue;
    }
    if (isMultiline(a)) {
      lines.push(`| ${cell(codeSpan(a.path))}${mark} | _see below_ | _see below_ |`);
      blocks.push(...multilineBlock(a));
      continue;
    }
    lines.push(`| ${cell(codeSpan(a.path))}${mark} | ${cell(side(a, "before"))} | ${cell(side(a, "after"))} |`);
  }
  return [...lines, ...blocks.length ? ["", ...blocks] : []];
}
var fenceFor = (lines) => "`".repeat(Math.max(3, ...lines.flatMap((l) => l.match(/`+/g) ?? []).map((r) => r.length + 1)));
function currentBlock(a, before2) {
  const b = before2.replace(/\n$/, "").split("\n");
  const fence = fenceFor(b);
  return [`**${codeSpan(a.path)}** (current value; the new one is known after apply)`, "", fence, ...b, fence, ""];
}
function multilineBlock(a) {
  const b = typeof a.before === "string" ? a.before.replace(/\n$/, "").split("\n") : [];
  const n = typeof a.after === "string" ? a.after.replace(/\n$/, "").split("\n") : [];
  const fence = fenceFor([...b, ...n]);
  const elided = a.hidden ? ` (${a.hidden} unchanged line${a.hidden === 1 ? "" : "s"} not in the plan output)` : "";
  const out = [`**${codeSpan(a.path)}**${elided}`, "", `${fence}diff`];
  let p = 0;
  while (p < b.length && p < n.length && b[p] === n[p]) p++;
  let s = 0;
  while (s < b.length - p && s < n.length - p && b[b.length - 1 - s] === n[n.length - 1 - s]) s++;
  for (let i = 0; i < p; i++) out.push(` ${b[i]}`);
  for (let i = p; i < b.length - s; i++) out.push(`-${b[i]}`);
  for (let i = p; i < n.length - s; i++) out.push(`+${n[i]}`);
  for (let i = b.length - s; i < b.length; i++) out.push(` ${b[i]}`);
  out.push(fence, "");
  return out;
}
var htmlText = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\r?\n/g, " ");
var htmlCode = (s) => `<code>${htmlText(s)}</code>`;
var MD = { code: codeSpan, text: mdText };
var HTML = { code: htmlCode, text: htmlText };
function reasonText(rc, f = MD) {
  const parts = [];
  if (rc.replaceOrder === "create-delete") parts.push("create before destroy");
  if (rc.reason) parts.push(REASON_TEXT[rc.reason] ?? f.text(rc.reason.replace(/_/g, " ")));
  if (rc.previousAddress) parts.push(`moved from ${f.code(rc.previousAddress)}`);
  if (rc.importId !== void 0) parts.push(rc.importIdUnknown ? "imported (id known after apply)" : `imported from ${f.code(rc.importId)}`);
  if (rc.deposed) parts.push(`deposed object ${f.text(rc.deposed)}`);
  if (rc.forces.length) parts.push(`forced by ${rc.forces.map(f.code).join(", ")}`);
  return parts.join("; ");
}
var REASON_TEXT = {
  replace_because_tainted: "tainted",
  replace_because_cannot_update: "the provider can't update it in place",
  replace_by_request: "replacement requested (-replace)",
  replace_by_triggers: "replace_triggered_by",
  delete_because_no_resource_config: "no longer in the configuration",
  delete_because_no_module: "its module is no longer in the configuration",
  delete_because_wrong_repetition: "count / for_each changed form",
  delete_because_count_index: "index out of range for count",
  delete_because_each_key: "key no longer in for_each",
  delete_because_no_move_target: "moved block has no target",
  read_because_config_unknown: "config refers to values not yet known",
  read_because_dependency_pending: "depends on a resource with changes pending",
  read_because_check_nested: "read again to verify a check block"
};
function toMarkdown(plan, opts) {
  const c = plan.counts;
  const lines = [`### Terraform plan: ${mdText(opts.title)}`, ""];
  const tool = plan.flavor === "opentofu" ? "OpenTofu" : plan.flavor === "terraform" ? "Terraform" : "";
  const meta = [tool && plan.terraformVersion ? `${tool} ${plan.terraformVersion}` : tool, plan.timestamp ? `planned ${plan.timestamp}` : ""].filter(Boolean).join(", ");
  const strong = (n, s) => n ? `**${s}**` : s;
  const head = [strong(c.create, `${c.create} to add`), `${c.update} to change`, strong(c.delete, `${c.delete} to destroy`)];
  if (c.replace) head.push(`**${c.replace} to replace**`);
  if (c.import) head.push(`${c.import} to import`);
  if (c.move) head.push(`${c.move} moved`);
  if (c.forget) head.push(`${c.forget} to forget`);
  if (c.read) head.push(`${c.read} to read`);
  lines.push(head.join(", ") + (meta ? ` \xB7 ${meta}` : ""), "");
  if (plan.errored) lines.push("> **The plan failed part way through.** What follows is what had been planned before the error.", "");
  for (const d of plan.diagnostics.filter((x) => x.severity === "error" || x.severity === "warning")) lines.push(`> **${d.severity === "error" ? "Error" : "Warning"}:** ${mdText(d.summary)}`, "");
  const changed = (opts.resources ?? plan.resources).filter((r) => r.action !== "no-op");
  const byAction = /* @__PURE__ */ new Map();
  for (const r of changed) byAction.set(r.action, [...byAction.get(r.action) ?? [], r]);
  if (changed.length) {
    lines.push("| Action | Count | Resource types |", "| --- | ---: | --- |");
    for (const action of [...byAction.keys()].sort((a, b) => ACTION_ORDER[a] - ACTION_ORDER[b])) {
      const rs = byAction.get(action);
      const types = [...new Set(rs.map((r) => r.type))].sort();
      const shown = types.slice(0, 6).map(codeSpan).join(", ") + (types.length > 6 ? ` and ${types.length - 6} more` : "");
      lines.push(`| ${actionSymbol(action)} ${ACTION_LABEL[action]} | ${rs.length} | ${shown} |`);
    }
    lines.push("");
  } else lines.push(plan.drift.length || c.outputs ? "No resource changes." : "No changes.", "");
  if (plan.drift.length) {
    lines.push(`#### Changed outside of ${tool || "Terraform"} (${plan.drift.length})`, "");
    for (const r of plan.drift) lines.push(`- ${codeSpan(r.address)}: ${r.action === "delete" ? "deleted" : "changed"}${r.changedKeys.length && r.action !== "delete" ? ` (${r.changedKeys.map(codeSpan).join(", ")})` : ""}`);
    lines.push("");
  }
  if (!opts.summaryOnly) {
    const sorted = [...changed].sort((a, b) => ACTION_ORDER[a.action] - ACTION_ORDER[b.action] || a.address.localeCompare(b.address));
    for (const r of sorted) {
      const label = `${htmlText(actionSymbol(r.action, r.replaceOrder))} ${htmlCode(r.address)}`;
      const why = reasonText(r, HTML);
      lines.push("<details>", `<summary>${label} \u2014 ${ACTION_LABEL[r.action]}${why ? ` (${why})` : ""}</summary>`, "");
      if (r.action === "move" || r.action === "no-op" && r.previousAddress) lines.push(`Moved from ${codeSpan(r.previousAddress)}; no other change.`);
      else if (r.action === "forget") lines.push("Removed from the state; the real object is kept.");
      else if (r.action === "import" && !r.changedKeys.length) lines.push(`Imported from ${r.importId !== void 0 ? codeSpan(r.importId) : "an id known after apply"}; the configuration matches.`);
      else lines.push(...attrTable(r.attrs));
      if (r.unparsed?.length) lines.push("", `_${r.unparsed.length} line${r.unparsed.length === 1 ? "" : "s"} of this resource could not be read._`);
      lines.push("", "</details>", "");
    }
  } else if (changed.length) {
    for (const action of [...byAction.keys()].sort((a, b) => ACTION_ORDER[a] - ACTION_ORDER[b])) {
      lines.push(`#### ${cap(ACTION_LABEL[action])} (${byAction.get(action).length})`, "");
      for (const r of byAction.get(action)) {
        const why = reasonText(r);
        lines.push(`- ${codeSpan(r.address)}${why ? ` \u2014 ${why}` : ""}`);
      }
      lines.push("");
    }
  }
  const outs = plan.outputs.filter((o) => o.action !== "no-op");
  if (outs.length) {
    lines.push(`#### Outputs (${outs.length})`, "", "| Output | Action | Before | After |", "| --- | --- | --- | --- |");
    for (const o of outs) lines.push(`| ${codeSpan(o.name)} | ${o.action === "delete" ? "destroy" : o.action} | ${cell(outputSide(o, "before"))} | ${cell(outputSide(o, "after"))} |`);
    lines.push("");
  }
  const failing = plan.checks.filter((k) => k.status !== "pass");
  if (failing.length) {
    lines.push(`#### Checks not passing (${failing.length})`, "");
    for (const k of failing) {
      const problems = k.instances.flatMap((x) => x.problems);
      lines.push(`- ${codeSpan(k.address)}: ${k.status}${problems.length ? ` \u2014 ${mdText(problems.join("; "))}` : ""}`);
    }
    lines.push("");
  }
  if (plan.source === "text" && plan.unparsed.length) lines.push(`_${plan.unparsed.length} line${plan.unparsed.length === 1 ? "" : "s"} of the plan text could not be read._`, "");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}
function outputSide(o, which) {
  if (which === "after" && o.afterUnknown) return "(known after apply)";
  if (which === "before" ? o.beforeSensitive || o.maskedBefore : o.afterSensitive || o.maskedAfter) return "(sensitive)";
  const v = o[which];
  if (v === void 0) return "";
  return codeSpan(renderValue(v)) + (which === "after" && o.afterPartlyUnknown ? " (parts known after apply)" : "");
}
var cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
function toSummary(plan, title) {
  const lines = [`${title}: ${summaryLine(plan.counts)}${plan.drift.length ? `, ${plan.drift.length} changed outside` : ""}${plan.errored ? " (plan errored)" : ""}`];
  const changed = plan.resources.filter((r) => r.action !== "no-op").sort((a, b) => ACTION_ORDER[a.action] - ACTION_ORDER[b.action] || a.address.localeCompare(b.address));
  let last = "";
  for (const r of changed) {
    if (r.action !== last) {
      lines.push("", `${ACTION_LABEL[r.action]}:`);
      last = r.action;
    }
    const why = r.forces.length ? ` (forced by ${r.forces.join(", ")})` : r.previousAddress ? ` (from ${r.previousAddress})` : "";
    lines.push(`  ${actionSymbol(r.action, r.replaceOrder)} ${r.address}${why}`);
  }
  const outs = plan.outputs.filter((o) => o.action !== "no-op");
  if (outs.length) {
    lines.push("", "outputs:");
    for (const o of outs) lines.push(`  ${o.action === "create" ? "+" : o.action === "delete" ? "-" : "~"} ${o.name}`);
  }
  return lines.join("\n") + "\n";
}

// vendor/terraform-plan-viewer/src/core/compare.ts
var before = (a) => a.beforeSensitive ? "(sensitive)" : a.before === void 0 ? "" : JSON.stringify(a.before);
var after = (a) => a.afterSensitive ? "(sensitive)" : a.afterUnknown ? "(unknown)" : a.after === void 0 ? "" : JSON.stringify(a.after);
function signature(r) {
  const m = /* @__PURE__ */ new Map();
  const walk = (list) => {
    for (const a of list) {
      if (a.kind === "same") continue;
      const whole = a.beforeSensitive || a.afterSensitive || a.afterUnknown;
      const kids = a.children ?? [];
      if (!kids.length || whole) {
        m.set(a.path, `${a.kind}:${before(a)}->${after(a)}`);
        continue;
      }
      const changed = kids.filter((c) => c.kind !== "same");
      if (kids.every((c) => /^\[\d+\]$/.test(c.key)) && changed.every((c) => !c.children?.length)) {
        const removed = changed.filter((c) => c.kind === "remove" || c.kind === "change").map(before).sort();
        const added = changed.filter((c) => c.kind === "add" || c.kind === "change").map(after).sort();
        m.set(a.path, `list:${JSON.stringify(removed)}->${JSON.stringify(added)}`);
      } else walk(kids);
    }
  };
  walk(r.attrs);
  return m;
}
function comparePlans(a, b) {
  const counts = { added: 0, removed: 0, action: 0, attrs: 0, same: 0 };
  const keyOf = (r) => r.deposed ? `${r.address} (deposed ${r.deposed})` : r.address;
  const byA = new Map(a.resources.map((r) => [keyOf(r), r]));
  const byB = new Map(b.resources.map((r) => [keyOf(r), r]));
  const rows = [];
  const addresses = [.../* @__PURE__ */ new Set([...byA.keys(), ...byB.keys()])].sort();
  for (const address of addresses) {
    const ra = byA.get(address);
    const rb = byB.get(address);
    const row = { address, status: "same" };
    if (ra) row.a = { action: ra.action, keys: ra.changedKeys };
    if (rb) row.b = { action: rb.action, keys: rb.changedKeys };
    if (!ra || !rb) {
      const only = ra ?? rb;
      if (only.action === "no-op") continue;
      row.status = ra ? "removed" : "added";
    } else if (ra.action !== rb.action) row.status = "action";
    else if (ra.action === "no-op") continue;
    else {
      const sa = signature(ra);
      const sb = signature(rb);
      const diff = [.../* @__PURE__ */ new Set([...sa.keys(), ...sb.keys()])].filter((p) => sa.get(p) !== sb.get(p)).sort();
      if (diff.length) {
        row.status = "attrs";
        row.diff = diff;
      }
    }
    counts[row.status]++;
    rows.push(row);
  }
  const order = { removed: 0, added: 1, action: 2, attrs: 3, same: 4 };
  rows.sort((x, y) => order[x.status] - order[y.status] || x.address.localeCompare(y.address));
  return { rows, counts };
}

// vendor/terraform-plan-viewer/src/core/index.ts
var NotAPlan = class extends Error {
};
function parsePlan(text, kind) {
  const k = kind ?? detectPlan(text) ?? (text.length > DETECT_TEXT_BYTES ? detectPlan(text, true) : void 0);
  if (k === "json") return parsePlanJson(text);
  if (k === "text") return parsePlanText(text);
  const t = text.trimStart();
  if (t.startsWith("{")) {
    try {
      return parsePlanJson(text);
    } catch (e) {
      if (e instanceof PlanJsonError) throw new NotAPlan(e.message);
      throw e;
    }
  }
  throw new NotAPlan("This doesn't look like a plan: no `format_version` and `resource_changes` (plan JSON), and none of the lines a `terraform plan` writes.");
}
export {
  ACTION_LABEL,
  ACTION_ORDER,
  DESTRUCTIVE,
  DETECT_BYTES,
  DETECT_TEXT_BYTES,
  NotAPlan,
  PlanJsonError,
  REASON_TEXT,
  UNKNOWN_PART,
  actionOf,
  actionSymbol,
  actionsOf,
  alignLists,
  attrAt,
  changedLeaves,
  cleanLog,
  codeSpan,
  comparePlans,
  countLeaves,
  countPlan,
  decodeText,
  describeJson,
  detectPlan,
  diffChange,
  emptyCounts,
  equal,
  forcedPaths,
  hasChanges,
  htmlText,
  isPlanJson,
  joinPath,
  looksLikeBinaryPlan,
  looksLikePlanJson,
  looksLikePlanText,
  maskAttrs,
  mdText,
  modulePath,
  parseEncodedJson,
  parsePlan,
  parsePlanJson,
  parsePlanText,
  parseResourceAddress,
  readPlanJson,
  renderValue,
  splitAddress,
  summaryLine,
  toMarkdown,
  toSummary,
  treeValue,
  unquote
};
