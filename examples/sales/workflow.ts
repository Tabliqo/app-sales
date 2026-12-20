import type { DataCall, DataProposal, DataValues } from "@tabliqo/sdk";
import { decimal, price, reopen, product, stored, pack } from "./pricing";

type Call = Extract<DataCall, { kind: "command" }>;
export function referenceInputs(values: DataValues) {
  return { customerId: String(values.customerId ?? ""), ...stored(price(reopen(values))) };
}
export function expired(v: DataValues, day: string) {
  return v.status !== "Accepted" && !!v.validThrough && String(v.validThrough) < day;
}
export function transition({ current, operation: op, input, reads }: Call): DataProposal {
  const v = current?.values,
    setup = reads.setup?.values,
    day = reads.runtime?.values.today;
  if (!current || !v || !setup || typeof day !== "string")
    return { error: "Reopen the saved quotation." };
  if (op === "review-submit" || op === "review-approve") {
    const lines = reopen(v),
      doc = price(lines);
    if (
      !v.customerId ||
      !v.customerAddress ||
      !v.seller ||
      !v.sellerAddress ||
      !v.validThrough ||
      !lines.length ||
      doc.summary.total === "0"
    )
      return { error: "Add an active customer with an address, a validity date and a positive total." };
    const customer = reads.customer;
    if (
      !customer ||
      customer.id !== v.customerId ||
      customer.revision !== v.customerRevision ||
      customer.values.archived
    )
      return { error: "The customer changed. Return to draft and refresh or replace it." };
    for (const [i, l] of lines.entries()) {
      if (!l.ref) continue;
      const row = reads["product" + i];
      if (
        !row ||
        row.id !== l.ref ||
        row.revision !== l.revision ||
        row.values.archived ||
        product(row, l).price !== l.price
      )
        return {
          error: "Line " + (i + 1) + " changed. Return to draft and refresh or replace the product.",
        };
    }
    if (expired(v, day)) return { error: "The quotation has expired." };
    if (op === "review-approve")
      return {
        values: {
          prefix: String(setup.prefix),
          event: "com.tabliqo.sales.quote-approved.v1",
          subject: [v.customerCode, v.customerName, v.customerAddress].join(" · "),
          amount: v.currency + " " + decimal(doc.summary.total),
          validity: v.validThrough,
        },
      };
    return { values: {} };
  }
  const detail = String(input.detail ?? "").trim();
  if (detail.length > 500) return { error: "Use at most 500 characters." };
  if (op === "review-return" || op === "issue-void")
    return detail ? { values: {} } : { error: "Enter a reason." };
  if (expired(v, day)) return { error: "The quotation has expired." };
  if (op === "issue-send" && (!detail || detail.length > 80))
    return { error: "Enter a delivery channel of up to 80 characters." };
  if (["issue-send", "issue-accept", "issue-decline"].includes(op)) return { values: {} };
  return { error: "Unsupported action." };
}

// Only the immutable issued revision is supplied. Internal notes and audit fields stay private.
export function documentModel({ current }: Call): DataProposal {
  if (current?.values.status !== "Approved") return { error: "An approved version is required." };
  const v = current.values;
  const doc = price(reopen(v));
  const formatted = Object.fromEntries(
    ["gross", "discount", "net", "tax", "total"].map((k) => [
      k,
      decimal(doc.summary[k as keyof typeof doc.summary]),
    ]),
  );
  return {
    values: {
      heading: "Quotation",
      title: String(v.title),
      reference: String(v.reference),
      issued: current.updated,
      validity: String(v.validThrough),
      currency: String(v.currency),
      issuer: [v.seller, v.sellerAddress].join("\n"),
      recipient: [v.customerCode, v.customerName, v.customerAddress].join("\n"),
      terms: String(v.terms),
      ...pack(
        doc.rows.map((l) => ({
          description: l.description,
          sku: l.sku,
          unit: l.unit,
          quantity: decimal(l.quantityMilli, 3),
          unitPrice: decimal(l.priceMinor),
          discount: decimal(l.discount),
          tax: decimal(l.tax),
          total: decimal(l.total),
        })),
        formatted,
      ),
    },
  };
}
