import type { DataRow, DataValues } from "@tabliqo/sdk";

export const maxLines = 20;
export type Line = {
  id: string;
  ref: string;
  revision: number;
  sku: string;
  description: string;
  unit: string;
  quantity: string;
  price: string;
  discount: string;
  tax: string;
  sourceTax: string;
};
export const amounts = ["gross", "discount", "net", "tax", "total"] as const;
export type Totals = Record<(typeof amounts)[number], string>;
type Priced = Totals &
  Pick<Line, "id" | "ref" | "revision" | "sku" | "description" | "unit"> & {
    position: number;
    quantityMilli: string;
    priceMinor: string;
    discountBps: string;
    taxBps: string;
    sourceTaxBps: string;
  };
export type Document = { rows: Priced[]; summary: Totals & { rule: number } };
export class LineError extends Error {
  constructor(
    public index: number,
    public field: string,
    message: string,
  ) {
    super((index >= 0 ? "Line " + (index + 1) + " · " : "") + message);
  }
}
export function decimal(n: unknown, places = 2) {
  const s = String(n).padStart(places + 1, "0");
  return s.slice(0, -places) + "." + s.slice(-places);
}
export function service(id: string): Line {
  return {
    id,
    ref: "",
    revision: 0,
    sku: "",
    description: "",
    unit: "hour",
    quantity: "1",
    price: "0.00",
    discount: "0",
    tax: "0",
    sourceTax: "0.00",
  };
}
export function product(row: DataRow, base: Line): Line {
  const p = row.values;
  return {
    ...base,
    ref: row.id,
    revision: row.revision,
    sku: String(p.sku),
    description: String(p.name),
    unit: String(p.unit),
    price: decimal(p.priceMinor),
    tax: decimal(p.taxBps),
    sourceTax: decimal(p.taxBps),
  };
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function scale(
  s: string,
  precision: number,
  min: bigint,
  max: bigint,
  i: number,
  k: string,
  help: string,
) {
  if (typeof s !== "string" || !/^\d{1,6}(\.\d{1,3})?$/.test(s)) throw new LineError(i, k, help);
  const [whole, fraction = ""] = s.split(".");
  const n = BigInt(whole + fraction.padEnd(precision, "0"));
  if (fraction.length > precision || n < min || n > max) throw new LineError(i, k, help);
  return n;
}
const round = (n: bigint, d: bigint) => (n + d / 2n) / d;
const sameKeys = (a: object, b: object) =>
  Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((k) => Object.hasOwn(a, k));
function equalFields(a: DataValues, b: DataValues) {
  return sameKeys(a, b) && Object.keys(b).every((k) => a[k] === b[k]);
}
export function price(lines: Line[]): Document {
  if (!Array.isArray(lines) || lines.length > maxLines)
    throw new LineError(-1, "lines", "Use up to 20 lines.");
  const ids = new Set<string>();
  const summary = { rule: 1, gross: "0", discount: "0", net: "0", tax: "0", total: "0" };
  const rows = lines.map((l, i) => {
    if (!l || !sameKeys(l, service("")) || typeof l.id !== "string" || !uuid.test(l.id) || ids.has(l.id))
      throw new LineError(i, "id", "Invalid or repeated line identity.");
    ids.add(l.id);
    if (
      typeof l.ref !== "string" ||
      typeof l.sku !== "string" ||
      l.sku.length > 32 ||
      !Number.isSafeInteger(l.revision) ||
      (l.ref
        ? !uuid.test(l.ref) || !l.sku || l.revision < 1
        : !!l.sku || l.revision !== 0 || l.sourceTax !== "0.00")
    )
      throw new LineError(i, "ref", "Check the product.");
    if (typeof l.description !== "string" || !l.description.trim() || l.description.length > 160)
      throw new LineError(i, "description", "Enter a description of up to 160 characters.");
    if (typeof l.unit !== "string" || !l.unit.trim() || l.unit.length > 32)
      throw new LineError(i, "unit", "Enter a unit of up to 32 characters.");
    const q = scale(l.quantity, 3, 1n, 9999999n, i, "quantity", "Quantity must be 0.001 to 9999.999.");
    const p = scale(
      l.price,
      2,
      0n,
      99999999n,
      i,
      "price",
      "Price must be 0 to 999999.99 with up to two decimals.",
    );
    const rate = (k: "discount" | "tax" | "sourceTax") =>
      scale(l[k], 2, 0n, 10000n, i, k, k + " must be 0 to 100 with up to two decimals.");
    const d = rate("discount"),
      t = rate("tax"),
      source = rate("sourceTax");
    const gross = round(q * p, 1000n),
      discount = round(gross * d, 10000n),
      net = gross - discount,
      tax = round(net * t, 10000n);
    const row = {
      id: l.id,
      position: i + 1,
      ref: l.ref,
      revision: l.revision,
      sku: l.sku,
      description: l.description.trim(),
      unit: l.unit.trim(),
      quantityMilli: String(q),
      priceMinor: String(p),
      discountBps: String(d),
      taxBps: String(t),
      sourceTaxBps: String(source),
      gross: String(gross),
      discount: String(discount),
      net: String(net),
      tax: String(tax),
      total: String(net + tax),
    };
    for (const key of amounts) summary[key] = String(BigInt(summary[key]) + BigInt(row[key]));
    return row;
  });
  return { rows, summary };
}

// The public v1.15.0 DataValues transport has 2,000 UTF-16 units per scalar.
// Keep the complete block within one command, without splitting a surrogate pair.
export function pack(rows: Line[] | Priced[], summary: DataValues): DataValues {
  if (rows.length > maxLines) throw new LineError(-1, "lines", "Use up to 20 lines.");
  let text = JSON.stringify({ rows, summary });
  const fields: DataValues = {};
  for (let i = 1; i <= 12; i++) {
    const end = /[\uD800-\uDBFF]/.test(text.charAt(1999)) ? 1999 : 2000;
    fields["rowsV1Part" + i] = text.slice(0, end);
    text = text.slice(end);
  }
  if (text) throw new LineError(-1, "lines", "Line data exceeds the message limit.");
  return fields;
}
function block(v: DataValues) {
  const parts = Array.from({ length: 12 }, (_, i) => v["rowsV1Part" + (i + 1)]);
  if (!parts.every((p) => typeof p === "string" && p.length <= 2000)) throw Error("Invalid row data");
  const data = JSON.parse(parts.join(""));
  if (
    !data ||
    !sameKeys(data, { rows: [], summary: {} }) ||
    !Array.isArray(data.rows) ||
    data.rows.length > maxLines ||
    !data.summary
  )
    throw Error("Invalid row data");
  return data;
}
export function inputLines(lines: Line[]) {
  return pack(lines, price(lines).summary);
}
export function stored(doc: Document) {
  return pack(doc.rows, doc.summary);
}
export function listedTotal(values: DataValues) {
  return block(values).summary.total ?? "0";
}
export function reopen(values: DataValues): Line[] {
  const d = block(values) as Document;
  if (!d.rows.length && !Object.keys(d.summary).length) return [];
  const lines = d.rows.map((r) => ({
    id: r.id,
    ref: r.ref,
    revision: r.revision,
    sku: r.sku,
    description: r.description,
    unit: r.unit,
    quantity: decimal(r.quantityMilli, 3),
    price: decimal(r.priceMinor),
    tax: decimal(r.taxBps),
    discount: decimal(r.discountBps),
    sourceTax: decimal(r.sourceTaxBps),
  }));
  const checked = price(lines);
  if (
    !equalFields(d.summary, checked.summary) ||
    checked.rows.some((row, i) => !equalFields(d.rows[i] ?? {}, row))
  )
    throw Error("Invalid stored amounts");
  return lines;
}
export function calculate(input: DataValues, old: Line[], reads: Record<string, DataRow | null>) {
  const { rows, summary } = block(input) as { rows: Line[]; summary: DataValues };
  const doc = price(rows);
  for (const [i, line] of rows.entries()) {
    if (!line.ref) continue;
    const previous = old.find(
      (l) => l.id === line.id && l.ref === line.ref && l.revision === line.revision,
    );
    const current = reads["product" + i];
    const trusted =
      previous ??
      (current &&
      current.id === line.ref &&
      !current.values.archived &&
      current.revision === line.revision
        ? product(current, line)
        : undefined);
    if (
      !trusted ||
      trusted.sku !== line.sku ||
      trusted.description !== line.description ||
      trusted.unit !== line.unit ||
      trusted.price !== line.price ||
      trusted.sourceTax !== line.sourceTax
    )
      throw new LineError(i, "ref", "Product changed. Refresh or replace it.");
  }
  if (!equalFields(summary, doc.summary))
    throw new LineError(-1, "lines", "Totals disagree. Check the quotation lines.");
  return doc;
}
