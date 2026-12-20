import type { DataCall, DataProposal } from "@tabliqo/sdk";
import { calculate, reopen, price, stored, LineError } from "./pricing";
import { transition, documentModel } from "./workflow";
import { currencies, zones } from "./choices";

// Only the broker can supply current records, resolve sources and commit the proposal.
export default function sales(call: DataCall): DataProposal {
  if (call.kind === "health") return { ready: true };
  const { operation: op, current, input: v, reads } = call;
  if (op.startsWith("document-")) return documentModel(call);
  const old = current?.values;
  const text = (key: string) => String(v[key]).trim();
  const invalid = (error: string) => ({ error });
  const setup = reads.setup?.values;
  if (op === "configure") {
    const seller = text("seller"),
      address = text("address"),
      prefix = text("prefix").toUpperCase(),
      currency = text("currency"),
      zone = text("zone");
    if (!seller || seller.length > 120 || !address || address.length > 400)
      return invalid("Enter the seller name and address.");
    if (!/^[A-Z0-9-]{1,16}$/.test(prefix) || !currencies.includes(currency) || !zones.includes(zone))
      return invalid("Check the prefix, currency and time zone.");
    if (
      (old?.locked && old.prefix !== prefix) ||
      ((old?.locked || old?.priced) && old.currency !== currency)
    )
      return invalid("The branch prefix or currency is already in use.");
    return {
      values: {
        seller,
        address,
        prefix,
        currency,
        zone,
        locked: old?.locked === true,
        priced: old?.priced === true,
      },
    };
  }
  if (!setup) return invalid("Ask the owner to set up this branch first.");
  if (old?.archived) return invalid("Archived records are read only.");
  if (op === "archive-product" || op === "archive-customer") {
    if (!old) return invalid("Choose an existing entry.");
    return { values: { ...old, archived: true } };
  }
  if (op === "save-customer" || op === "save-product") {
    const name = text("name"),
      code = text(op === "save-product" ? "sku" : "code");
    if (!name || name.length > 120 || !code || code.length > 32)
      return invalid("Enter a name and a code of up to 32 characters.");
    if (op === "save-customer") {
      const address = text("address"),
        email = text("email");
      if (
        address.length > 400 ||
        email.length > 254 ||
        (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      )
        return invalid("Check the address and email.");
      return { values: { name, code, address, email, archived: false } };
    }
    const unit = text("unit"),
      priceMinor = Number(v.priceMinor),
      taxBps = Number(v.taxBps);
    if (
      !unit ||
      unit.length > 32 ||
      priceMinor < 0 ||
      priceMinor > 99999999 ||
      taxBps < 0 ||
      taxBps > 10000
    )
      return invalid("Check unit, price and tax rate.");
    return {
      values: { name, sku: code, unit, priceMinor, taxBps, archived: false },
      ...(!setup.priced ? { related: { setup: { ...setup, priced: true } } } : {}),
    };
  }
  if (op.startsWith("review-") || op.startsWith("issue-")) return transition(call);
  if (op === "duplicate") {
    const source = reads.original;
    if (old || !source || source.revision !== v.sourceRevision)
      return invalid("Reopen the original draft before duplicating.");
    const lines = reopen(source.values);
    // Derive opaque line IDs from the new quote UUID and position. Retry is deterministic.
    const ids = new Set(lines.map((l) => l.id));
    const copy = lines.map((line, i) => {
      const id = call.id.slice(0, 14) + "8" + call.id.slice(15, -2) + i.toString(16).padStart(2, "0");
      if (ids.has(id)) throw Error("Repeated copy identity");
      return { ...line, id };
    });
    return {
      values: { ...source.values, ...stored(price(copy)), sourceId: source.id, validThrough: "" },
    };
  }
  if (op !== "save-draft" && op !== "save-lines") return invalid("Unsupported operation.");
  const title = text("title"),
    validThrough = text("validThrough"),
    terms = text("terms");
  if (!title || title.length > 120) return invalid("Enter a title of up to 120 characters.");
  if (validThrough) {
    const date = new Date(validThrough + "T00:00:00Z");
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(validThrough) ||
      !Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== validThrough
    )
      return invalid("Use a valid calendar date.");
  }
  const customer = reads.customer;
  const retained = old && old.customerId === v.customerId && old.customerRevision === v.customerRevision;
  if (
    !retained &&
    (v.customerId
      ? !customer || customer.values.archived || customer.revision !== v.customerRevision
      : v.customerRevision !== 0)
  )
    return invalid("Select an active customer again. The customer has changed.");
  let pricing: ReturnType<typeof stored>;
  try {
    const prior = old ? reopen(old) : [];
    pricing = stored(op === "save-lines" ? calculate(v, prior, reads) : price(prior));
  } catch (error) {
    return invalid(error instanceof LineError ? error.message : "Check quotation lines and amounts.");
  }
  const values = {
    ...pricing,
    title,
    validThrough,
    terms,
    sourceId: old?.sourceId ?? "",
    customerId: v.customerId,
    customerRevision: v.customerRevision,
    customerName: retained ? old.customerName : (customer?.values.name ?? ""),
    customerCode: retained ? old.customerCode : (customer?.values.code ?? ""),
    customerAddress: retained ? old.customerAddress : (customer?.values.address ?? ""),
    seller: old?.seller ?? setup.seller,
    sellerAddress: old?.sellerAddress ?? setup.address,
    currency: old?.currency ?? setup.currency,
    zone: old?.zone ?? setup.zone,
  };
  return { values, ...(!setup.locked ? { related: { setup: { ...setup, locked: true } } } : {}) };
}
