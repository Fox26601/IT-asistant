import type { SiteLinks } from "./siteLinks.js";

export type CreatorFormat = "personal" | "webcam" | "customs";

export const CREATOR_FORMATS: readonly CreatorFormat[] = [
  "personal",
  "webcam",
  "customs",
];

export type DirectoryEntry = {
  key: string;
  name: string;
  formats: CreatorFormat[];
};

type Raw = Record<string, unknown>;

function asRecord(v: unknown): Raw | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : null;
}

function asRecords(v: unknown): Raw[] {
  return Array.isArray(v) ? v.map(asRecord).filter((r): r is Raw => r !== null) : [];
}

function str(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

export function isCreatorFormat(v: unknown): v is CreatorFormat {
  return typeof v === "string" && (CREATOR_FORMATS as readonly string[]).includes(v);
}

/** `label_for_chat` without the leading "@" (a bare @name renders as a Telegram mention). */
function creatorName(c: Raw): string {
  return (
    str(c.label_for_chat).replace(/^@/, "") ||
    str(c.display_name) ||
    str(c.slug)
  );
}

function creatorKey(c: Raw): string {
  return str(c.creator_key) || str(c.slug) || creatorName(c).toLowerCase();
}

/**
 * Per-creator availability by format, derived only from site catalog data:
 * - personal / webcam: `catalog.creators[].meeting_types`
 * - customs: `catalog.customs.creators[].accepts_customs`
 * Creators with no available format are not part of the directory.
 */
export function buildCreatorDirectory(catalog: unknown): DirectoryEntry[] {
  const root = asRecord(catalog);
  if (!root) return [];
  const byKey = new Map<string, DirectoryEntry>();
  const entryFor = (c: Raw): DirectoryEntry | null => {
    const name = creatorName(c);
    if (!name) return null;
    const key = creatorKey(c);
    let entry = byKey.get(key);
    if (!entry) {
      entry = { key, name, formats: [] };
      byKey.set(key, entry);
    }
    return entry;
  };
  const add = (entry: DirectoryEntry | null, format: CreatorFormat) => {
    if (entry && !entry.formats.includes(format)) entry.formats.push(format);
  };

  for (const c of asRecords(root.creators)) {
    const entry = entryFor(c);
    const types = Array.isArray(c.meeting_types) ? c.meeting_types : [];
    for (const t of types) {
      if (t === "personal" || t === "webcam") add(entry, t);
    }
  }
  const customs = asRecord(root.customs);
  for (const c of asRecords(customs?.creators)) {
    if (c.accepts_customs === true) add(entryFor(c), "customs");
  }
  return [...byKey.values()].filter((e) => e.formats.length > 0);
}

export function creatorsForFormat(
  directory: DirectoryEntry[],
  format: CreatorFormat
): DirectoryEntry[] {
  return directory.filter((e) => e.formats.includes(format));
}

export function creatorNamesByFormat(
  directory: DirectoryEntry[]
): Record<CreatorFormat, string[]> {
  return {
    personal: creatorsForFormat(directory, "personal").map((e) => e.name),
    webcam: creatorsForFormat(directory, "webcam").map((e) => e.name),
    customs: creatorsForFormat(directory, "customs").map((e) => e.name),
  };
}

export type CreatorSelection = {
  format: CreatorFormat;
  creators: { name: string; creator_key: string }[];
  none_available: boolean;
  other_formats: Partial<Record<CreatorFormat, string[]>>;
};

/** Allowed creator set for one format, plus real alternatives from the same data. */
export function selectCreators(
  directory: DirectoryEntry[],
  format: CreatorFormat
): CreatorSelection {
  const allowed = creatorsForFormat(directory, format);
  const byFormat = creatorNamesByFormat(directory);
  const other: Partial<Record<CreatorFormat, string[]>> = {};
  for (const f of CREATOR_FORMATS) {
    if (f !== format && byFormat[f].length) other[f] = byFormat[f];
  }
  return {
    format,
    creators: allowed.map((e) => ({ name: e.name, creator_key: e.key })),
    none_available: allowed.length === 0,
    other_formats: other,
  };
}

/**
 * Public creator fields only. Never pass email/login/phone/telegram/KYC/
 * password/admin fields into the model (HF catalog may include them).
 */
const CREATOR_PUBLIC_KEYS = new Set([
  "creator_key",
  "slug",
  "display_name",
  "label_for_chat",
  "meeting_types",
  "name",
  "available_formats",
  "tagline",
  "bio_short",
  "bio",
  "city",
  "timezone",
  "languages",
  "practices",
  "packages",
  "prices",
  "price_usd",
  "min_price_usd",
  "bookable",
  "accepts_customs",
  "open_collab",
  "solo_packages",
  "group_practices",
  "personal_customs_boundaries",
  "customs_offer",
]);

const CREATOR_DENY_KEY_RE =
  /email|e_?mail|login|password|passwd|phone|telegram|kyc|ssn|passport|secret|token|admin|internal|user_id|userid|account_id|wallet|iban|card/i;

const CATALOG_ROOT_DENY = new Set([
  "creators",
  "customs",
  "site_paths",
  "customs_order_path",
  "admin",
  "users",
  "emails",
  "secrets",
]);

function isDeniedCreatorKey(key: string): boolean {
  return CREATOR_DENY_KEY_RE.test(key);
}

/** Allowlist public creator fields; drop anything that looks like PII/secrets. */
export function pickPublicCreatorFields(c: Raw): Raw {
  const out: Raw = {};
  for (const [k, v] of Object.entries(c)) {
    if (isDeniedCreatorKey(k)) continue;
    if (!CREATOR_PUBLIC_KEYS.has(k)) continue;
    if (k === "thumb") continue;
    out[k] = v;
  }
  return out;
}

/**
 * Catalog view handed to the model: one creator roster that carries
 * `available_formats`, no creators without an available format, no bare
 * site paths (absolute `site_links` instead), no media / PII / secret fields.
 */
export function shapeCatalogForModel(
  catalog: unknown,
  links: SiteLinks
): Raw | null {
  const root = asRecord(catalog);
  if (!root) return null;
  const directory = buildCreatorDirectory(root);
  const formatsByKey = new Map(directory.map((e) => [e.key, e]));

  const roster = new Map<string, Raw>();
  for (const c of asRecords(root.creators)) {
    const entry = formatsByKey.get(creatorKey(c));
    if (!entry) continue;
    roster.set(entry.key, {
      ...pickPublicCreatorFields(c),
      creator_key: entry.key,
      name: entry.name,
      available_formats: entry.formats,
    });
  }
  const customs = asRecord(root.customs);
  for (const c of asRecords(customs?.creators)) {
    const entry = formatsByKey.get(creatorKey(c));
    if (!entry || !entry.formats.includes("customs")) continue;
    const offer = {
      solo_packages: c.solo_packages,
      group_practices: c.group_practices,
      personal_customs_boundaries: c.personal_customs_boundaries,
      open_collab: c.open_collab,
    };
    const existing = roster.get(entry.key);
    if (existing) {
      roster.set(entry.key, { ...existing, customs_offer: offer });
    } else {
      roster.set(entry.key, {
        creator_key: entry.key,
        name: entry.name,
        label_for_chat: typeof c.label_for_chat === "string" ? c.label_for_chat : undefined,
        available_formats: entry.formats,
        customs_offer: offer,
      });
    }
  }

  const out: Raw = {};
  for (const [k, v] of Object.entries(root)) {
    if (CATALOG_ROOT_DENY.has(k) || isDeniedCreatorKey(k)) continue;
    out[k] = v;
  }
  out.creators = [...roster.values()];
  out.creators_by_format = creatorNamesByFormat(directory);
  out.site_links = links;
  if (customs) {
    const { creators: _c, order_path: _o, ...rest } = customs;
    const customsOut: Raw = {};
    for (const [k, v] of Object.entries(rest)) {
      if (isDeniedCreatorKey(k)) continue;
      customsOut[k] = v;
    }
    out.customs = { ...customsOut, order_url: links.customs };
  }
  return out;
}
