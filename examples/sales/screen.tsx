import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { DataBridge, DataRequest, DataReply, DataRow, DataValues } from "@tabliqo/sdk";
import {
  amounts,
  decimal,
  inputLines,
  LineError,
  type Line,
  listedTotal,
  maxLines,
  price,
  product,
  reopen,
  service,
} from "./pricing";
import { referenceInputs, expired } from "./workflow";
import { currencies, zones } from "./choices";
declare global {
  interface Window {
    tabliqo: DataBridge;
  }
}
const bridge = window.tabliqo;
const dark = document.documentElement.dataset.theme === "dark";
const [ink, muted, border, bg, paper, accent, soft, alert] = dark
  ? ["#f2f1fa", "#bebdcd", "#414153", "#181822", "#232332", "#bbaaff", "#373054", "#ff9d99"]
  : ["#1e2032", "#5f6276", "#dee1eb", "#f8f9fc", "#ffffff", "#6444d6", "#f0edff", "#a52240"];
const row: CSSProperties = { display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" };
const spread: CSSProperties = { ...row, justifyContent: "space-between" };
const panel: CSSProperties = {
  border: "1px solid " + border,
  borderRadius: 13,
  background: paper,
  padding: 20,
  minWidth: 0,
};
const input: CSSProperties = {
  minWidth: 0,
  width: "100%",
  boxSizing: "border-box",
  font: "inherit",
  padding: "9px 11px",
  background: paper,
  border: "1px solid " + border,
  color: ink,
  borderRadius: 8,
  minHeight: 41,
};
const button: CSSProperties = {
  ...input,
  width: "auto",
  fontWeight: 550,
  cursor: "pointer",
  whiteSpace: "nowrap",
};
const primary: CSSProperties = {
  ...button,
  color: "white",
  background: "#6444d6",
  borderColor: "#6444d6",
};
const caption: CSSProperties = { fontSize: 13, color: muted, fontWeight: 500 };
const tag: CSSProperties = {
  color: accent,
  padding: "4px 9px",
  fontWeight: 600,
  background: soft,
  fontSize: 12,
  borderRadius: 6,
};
const grid: CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit,minmax(min(230px,100%),1fr))",
  gap: 16,
};
const titleStyle: CSSProperties = { fontSize: 26, letterSpacing: -0.7, margin: 0 };
document.title = "Tabliqo Sales";
document.body.style.margin = "0";
// Reserve the sticky toolbar when tabbing back through a long editor.
document.documentElement.style.scrollPaddingBlock = "92px 12px";
document.body.style.background = bg;
const names = {
  drafts: "Quotations",
  customers: "Customers",
  products: "Products",
  setup: "Branch setup",
};
const single = { drafts: "draft", customers: "customer", products: "product", setup: "branch setup" };
type Kind = keyof typeof names;
type Entry = {
  kind: Kind;
  id: string;
  revision: number;
  fields: Record<string, string>;
  initial: string;
  lines: Line[];
  original?: DataRow;
  historic?: boolean;
};
const label = (v: DataValues) => [v.code, v.name, v.address].filter(Boolean).join(" · ");

function hundredths(value: string) {
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return -1;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}
function entry(kind: Kind, r?: DataRow): Entry {
  const v = r?.values ?? {};
  const fields: Record<string, string> = {};
  for (const [k, value] of Object.entries(v)) if (!k.startsWith("rowsV1Part")) fields[k] = String(value);
  const lines = kind === "drafts" && r ? reopen(v) : [];
  if (kind === "setup" && !r) Object.assign(fields, { currency: "USD", prefix: "MAIN", zone: "UTC" });
  if (kind === "products")
    Object.assign(fields, { price: decimal(v.priceMinor ?? 0), tax: decimal(v.taxBps ?? 0) });
  return {
    kind,
    id: r?.id ?? (kind === "setup" ? "singleton" : crypto.randomUUID()),
    revision: r?.revision ?? 0,
    fields,
    lines,
    initial: JSON.stringify([fields, lines]),
    original: r,
  };
}
function list(collection: Kind, query = "", page = 0, includeArchived = false) {
  return bridge.data({ kind: "list", version: 2, collection, query, page, includeArchived });
}
function get(collection: Kind, id: string, revision?: number) {
  return bridge.data({ kind: "get", version: 2, collection, id, ...(revision ? { revision } : {}) });
}
function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const trigger = document.activeElement;
    el.showModal();
    el.querySelector("input")?.focus();
    return () => {
      el.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      style={{ ...panel, width: "min(460px,78vw)", color: ink, boxShadow: "0 12px 70px #12112250" }}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <h2 style={{ fontSize: 19, margin: "0 0 15px" }}>{title}</h2>
      {children}
    </dialog>
  );
}
function Lines({
  lines,
  selected,
  select,
  change,
  choose,
  sources,
  view,
  currency,
}: {
  lines: Line[];
  selected: string;
  select: (id: string) => void;
  change: (lines: Line[], selected?: string) => void;
  choose: (id?: string) => void;
  sources: Record<string, DataRow | null>;
  view: boolean;
  currency: string;
}) {
  let priced: ReturnType<typeof price> | undefined;
  let issue: LineError | undefined;
  try {
    priced = price(lines);
  } catch (e) {
    if (e instanceof LineError) issue = e;
    else throw e;
  }
  const numeric: CSSProperties = {
    fontVariantNumeric: "tabular-nums",
    direction: "ltr",
    whiteSpace: "nowrap",
  };
  function replace(item: Line) {
    change(lines.map((l) => (l.id === item.id ? item : l)));
  }
  function move(i: number, by: number) {
    const next = lines.slice();
    const [part] = next.splice(i, 1);
    if (part) {
      next.splice(i + by, 0, part);
      change(next, part.id);
    }
  }
  const names = { gross: "Gross", discount: "Discount", net: "Net", tax: "Tax", total: "Total" };
  return (
    <section
      aria-label="Quotation lines"
      style={{ minWidth: 0, borderBlock: "1px solid " + border, paddingBlock: 16 }}
    >
      <div style={spread}>
        <h2 style={{ fontSize: 17, margin: 0 }}>
          Lines{" "}
          <span style={tag}>
            {lines.length} / {maxLines}
          </span>
        </h2>
        {!view && (
          <div style={row}>
            <button
              style={button}
              type="button"
              disabled={lines.length >= maxLines}
              onClick={() => choose()}
            >
              Add product
            </button>
            <button
              style={button}
              type="button"
              disabled={lines.length >= maxLines}
              onClick={() => {
                const line = service(crypto.randomUUID());
                change([...lines, line], line.id);
                requestAnimationFrame(() =>
                  document.getElementById("line-" + lines.length + "-description")?.focus(),
                );
              }}
            >
              Add service
            </button>
          </div>
        )}
      </div>
      {!lines.length && <p style={caption}>No lines yet. A draft can be saved with a title alone.</p>}
      {lines.map((l, i) => {
        const current = sources["products/" + l.ref],
          amount = priced?.rows[i];
        const expanded = selected === l.id;
        const error = issue?.index === i ? issue : undefined;
        const prefix = "line-" + i + "-";
        function control(
          k: "description" | "quantity" | "price" | "unit" | "discount" | "tax",
          name: string,
          limit = 16,
        ) {
          const numericField = k !== "description" && k !== "unit";
          const locked = view || (!!l.ref && ["description", "unit", "price"].includes(k));
          return (
            <label style={{ display: "grid", minWidth: 0, gap: 4 }}>
              <span style={caption}>{name}</span>
              <input
                id={prefix + k}
                aria-label={"Line " + (i + 1) + " " + name}
                style={{
                  ...input,
                  ...(numericField ? numeric : {}),
                  ...(locked ? { background: bg } : {}),
                  ...(error?.field === k ? { borderColor: alert } : {}),
                }}
                dir={numericField ? "ltr" : "auto"}
                inputMode={numericField ? "decimal" : "text"}
                readOnly={locked}
                maxLength={limit}
                aria-invalid={error?.field === k}
                aria-describedby={error?.field === k ? prefix + "error" : undefined}
                value={l[k]}
                onChange={(e) => replace({ ...l, [k]: e.target.value })}
              />
            </label>
          );
        }
        return (
          <article
            key={l.id}
            aria-label={"Line " + (i + 1)}
            style={{
              marginTop: 10,
              border: "1px solid " + (expanded ? accent : border),
              borderRadius: 10,
              overflowWrap: "anywhere",
            }}
          >
            <button
              type="button"
              onClick={() => select(expanded ? "" : l.id)}
              aria-expanded={expanded}
              aria-controls={prefix + "editor"}
              style={{
                ...button,
                ...spread,
                width: "100%",
                whiteSpace: "normal",
                textAlign: "start",
                border: 0,
                background: expanded ? soft : paper,
              }}
            >
              <span style={{ flex: "1 1 170px" }}>
                {i + 1}. <bdi>{l.description || "New service"}</bdi>{" "}
                <small style={caption}>{l.sku || "Service"}</small>
              </span>
              <bdi style={{ ...caption, ...numeric }}>
                {l.quantity} × {l.price} · {l.discount}% off · {l.tax}% tax
              </bdi>
              <strong style={numeric}>
                {amount ? decimal(amount.total) : "—"} {expanded ? "▴" : "▾"}
              </strong>
            </button>
            {error && (
              <div role="alert" id={prefix + "error"} style={{ padding: 8, color: alert }}>
                {error.message}
              </div>
            )}
            {l.ref && current !== undefined && (!current || current.revision !== l.revision) && (
              <div style={{ padding: 12, background: bg }}>
                <b>Product changed</b>
                <div>
                  Saved ·{" "}
                  <bdi>{[l.sku, l.description, l.unit, l.price, l.sourceTax + "% tax"].join(" · ")}</bdi>
                </div>
                {current && (
                  <div>
                    Current ·{" "}
                    <bdi>
                      {[
                        current.values.sku,
                        current.values.name,
                        current.values.unit,
                        decimal(current.values.priceMinor),
                        decimal(current.values.taxBps) + "% tax",
                      ].join(" · ")}
                    </bdi>
                  </div>
                )}
                {!current || current.values.archived ? (
                  <strong>Archived or unavailable. Replace this product before submission.</strong>
                ) : (
                  !view && (
                    <button type="button" style={button} onClick={() => replace(product(current, l))}>
                      Refresh product
                    </button>
                  )
                )}
              </div>
            )}
            <div hidden={!expanded} id={prefix + "editor"} style={{ padding: 14 }}>
              <div
                style={{
                  ...grid,
                  gridTemplateColumns: "repeat(auto-fit,minmax(min(125px,100%),1fr))",
                  gap: 10,
                }}
              >
                <div style={{ gridColumn: "1 / -1" }}>{control("description", "Description", 160)}</div>
                {control("unit", "Unit", 32)}
                {control("quantity", "Quantity")}
                {control("price", "Unit price")}
                {control("discount", "Discount %")}
                {control("tax", "Tax %")}
              </div>
              {amount && (
                <div style={{ ...row, ...caption, marginTop: 12 }}>
                  {amounts.map((k) => (
                    <span key={k}>
                      {names[k]} <bdi style={numeric}>{decimal(amount[k])}</bdi>
                    </span>
                  ))}
                </div>
              )}
              {!view && (
                <div style={{ ...row, marginTop: 12 }}>
                  {l.ref && (
                    <button type="button" style={button} onClick={() => choose(l.id)}>
                      Replace product
                    </button>
                  )}
                  <button type="button" style={button} disabled={i === 0} onClick={() => move(i, -1)}>
                    Move up
                  </button>
                  <button
                    type="button"
                    style={button}
                    disabled={i === lines.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    Move down
                  </button>
                  <button
                    type="button"
                    style={{ ...button, color: alert }}
                    onClick={() =>
                      change(
                        lines.filter((row) => row.id !== l.id),
                        "",
                      )
                    }
                  >
                    Remove
                  </button>
                </div>
              )}
            </div>
          </article>
        );
      })}
      <div aria-live="polite" style={{ ...row, justifyContent: "end", marginTop: 16, gap: 20 }}>
        {priced ? (
          amounts.map((k) => (
            <div key={k} style={{ textAlign: "end" }}>
              <span style={caption}>{names[k]}</span>
              <div
                id={"amount-" + k}
                style={{
                  ...numeric,
                  fontWeight: 650,
                  fontSize: k === "total" ? 19 : 15,
                  color: k === "total" ? accent : ink,
                }}
              >
                {k === "total" ? currency + " " : ""}
                {decimal(priced.summary[k])}
              </div>
            </div>
          ))
        ) : (
          <span style={caption}>Correct the line to calculate totals.</span>
        )}
      </div>
    </section>
  );
}
function statusLabel(v: DataValues) {
  const status = String(v.status || "Draft");
  if (!["Approved", "Sent"].includes(status)) return status;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: String(v.zone),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const today = ["year", "month", "day"].map((k) => parts.find((p) => p.type === k)?.value).join("-");
  return expired(v, today) ? "Expired" : status;
}
const actions = {
  "review-submit": "Submit for review",
  "review-return": "Return for changes",
  "review-approve": "Approve",
  "issue-send": "Mark sent",
  "issue-accept": "Record acceptance",
  "issue-decline": "Record decline",
  "issue-void": "Void",
  "document-preview": "Preview",
  "document-pdf": "Save PDF",
  "document-print": "Print",
};
type Operation = keyof typeof actions;
function Sales() {
  const [decision, decide] = useState<Operation>(),
    [detail, describe] = useState("");
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => tick((n) => n + 1), 30000);
    return () => clearInterval(timer);
  }, []);
  const [branch, setBranch] = useState<DataRow>(),
    [access, setAccess] = useState<DataReply["access"]>();
  const [tab, setTab] = useState<Kind>("drafts"),
    [query, search] = useState(""),
    [page, paginate] = useState(0),
    [archived, include] = useState(false);
  const [results, show] = useState<DataReply>(),
    [edit, setEdit] = useState<Entry>(),
    [parent, keep] = useState<Entry>();
  const [pending, wait] = useState(false),
    [err, report] = useState(""),
    [message, notice] = useState(""),
    [conflict, compare] = useState<DataRow>();
  const [prompt, ask] = useState<"discard" | "archive" | "choose" | "product" | "duplicate">();
  const [choices, suggest] = useState<DataReply>(),
    [term, find] = useState(""),
    [offset, skip] = useState(0);
  const copied = useRef(new Map<string, string>());
  function copyId(id: string, i: number, line: string) {
    const key = id + "/" + line + "/" + i;
    const next = copied.current.get(key) ?? crypto.randomUUID();
    copied.current.set(key, next);
    return next;
  }
  const [selected, selectLine] = useState("");
  const [sources, setSources] = useState<Record<string, DataRow | null>>({});
  const [refresh, reload] = useState(0);
  const lastField = useRef<HTMLElement | null>(null);
  const restoreRow = useRef("");
  const disabled = useRef(false),
    opener = useRef<HTMLElement | null>(null),
    retry = useRef<{ key: string; id: string } | undefined>(undefined);
  const owner = access === "owner",
    canEdit = owner || access === "write";
  const dirty = (e?: Entry) => !!e && JSON.stringify([e.fields, e.lines]) !== e.initial;
  const changed = dirty(edit) || dirty(parent);
  // Serialize broker messages even when a new keystroke supersedes a pending search.
  const queue = useRef(Promise.resolve());
  function read(fn: () => Promise<DataReply>) {
    const task = queue.current.then(fn);
    queue.current = task.then(
      () => {},
      () => {},
    );
    return task;
  }
  useLayoutEffect(() => bridge.dirty(changed || pending), [changed, pending]);
  useEffect(() => {
    let live = true;
    read(() => get("setup", "singleton"))
      .then((r) => {
        if (live) {
          setAccess(r.access);
          setBranch(r.rows[0]);
        }
      })
      .catch(() => {
        if (live) report("Could not load branch setup. Reopen Sales.");
      });
    return () => {
      live = false;
    };
  }, [refresh]);
  useEffect(() => {
    if (!branch || edit) return;
    let live = true;
    show(undefined);
    const timer = setTimeout(() => {
      read(() => list(tab, query, page, archived))
        .then((r) => {
          if (live) {
            show(r);
            const restore = restoreRow.current;
            if (restore)
              requestAnimationFrame(() => {
                (document.getElementById(restore) ?? document.getElementById("heading"))?.focus();
              });
            restoreRow.current = "";
          }
        })
        .catch(() => {
          if (live) report("List unavailable. Try again.");
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [branch, tab, query, page, archived, edit, refresh]);
  useLayoutEffect(() => {
    if (prompt !== "choose" && prompt !== "product") return;
    let live = true;
    suggest(undefined);
    const timer = setTimeout(() => {
      read(() => list(prompt === "product" ? "products" : "customers", term, offset))
        .then((r) => {
          if (live) suggest(r);
        })
        .catch(() => {
          if (live) {
            ask(undefined);
            report("Directory search unavailable.");
          }
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [prompt, term, offset]);
  const references = JSON.stringify(
    edit?.kind === "drafts" &&
      !edit.historic &&
      ["Draft", "In review"].includes(edit.fields.status || "Draft")
      ? [edit.fields.customerId || "", ...new Set(edit.lines.map((l) => l.ref).filter(Boolean))]
      : [],
  );
  useEffect(() => {
    let live = true;
    setSources({});
    const [customer, ...products] = JSON.parse(references) as string[];
    async function compareSources() {
      const current: Record<string, DataRow | null> = {};
      for (const [kind, id] of [
        ["customers", customer] as const,
        ...products.map((id) => ["products", id] as const),
      ]) {
        if (!id || !live) continue;
        const result = await read(() => get(kind, id));
        current[kind + "/" + id] = result.rows[0] ?? null;
      }
      if (live) setSources(current);
    }
    void compareSources().catch(() => {
      if (live) report("Source comparison unavailable. Reopen the draft.");
    });
    return () => {
      live = false;
    };
  }, [references, refresh, edit?.id]);
  const focus = (id: string) => requestAnimationFrame(() => document.getElementById(id)?.focus());
  function clear() {
    report("");
    notice("");
    compare(undefined);
    ask(undefined);
  }
  function open(kind: Kind, r?: DataRow) {
    opener.current = document.activeElement as HTMLElement;
    clear();
    selectLine("");
    if (kind === "drafts" && r) {
      void run(async () => {
        const detail = (await read(() => get("drafts", r.id))).rows[0];
        if (!detail) throw Error();
        setEdit(entry(kind, detail));
        focus("title");
      });
    } else {
      setEdit(entry(kind, r));
      focus(kind === "drafts" ? "title" : "heading");
    }
  }
  function leave() {
    clear();
    if (parent) {
      setEdit(parent);
      keep(undefined);
      focus("quick");
      return;
    }
    setEdit(undefined);
    restoreRow.current = opener.current?.id || "heading";
  }
  function cancelPrompt() {
    ask(undefined);
    if (prompt === "discard") requestAnimationFrame(() => lastField.current?.focus());
  }
  function close() {
    if (dirty(edit)) ask("discard");
    else leave();
  }
  function selectCustomer(base: Entry, customer?: DataRow) {
    setEdit({
      ...base,
      fields: {
        ...base.fields,
        customerId: customer?.id ?? "",
        customerRevision: String(customer?.revision ?? 0),
        customerName: String(customer?.values.name ?? ""),
        customerCode: String(customer?.values.code ?? ""),
        customerAddress: String(customer?.values.address ?? ""),
      },
    });
    keep(undefined);
    ask(undefined);
    focus("choose");
  }
  async function run(task: () => Promise<void>) {
    if (disabled.current) return;
    disabled.current = true;
    wait(true);
    report("");
    notice("");
    try {
      await task();
    } catch (e) {
      if (e instanceof LineError) {
        report(e.message);
        const line = edit?.lines[e.index];
        if (line) {
          selectLine(line.id);
          focus("line-" + e.index + "-" + e.field);
        }
        return;
      }
      report(
        e instanceof Error && e.message.startsWith("Check ")
          ? e.message
          : "Could not confirm the request. Retry without changing the fields or reopen the list.",
      );
    } finally {
      wait(false);
      disabled.current = false;
    }
  }
  function save(action: "save" | "archive" | "duplicate" | "copy" = "save") {
    if (!edit) return;
    const { kind, fields: f } = edit;
    void run(async () => {
      let operation = "",
        values: DataValues = {};
      if (action === "archive") operation = "archive-" + single[kind];
      else if (action === "duplicate") {
        operation = "duplicate";
        values = { sourceId: edit.id, sourceRevision: edit.revision };
      } else if (kind === "setup") {
        operation = "configure";
        values = {
          seller: f.seller ?? "",
          address: f.address ?? "",
          prefix: f.prefix ?? "",
          currency: f.currency,
          zone: f.zone,
        };
      } else if (kind === "customers") {
        operation = "save-customer";
        values = {
          name: f.name ?? "",
          code: f.code ?? "",
          email: f.email ?? "",
          address: f.address ?? "",
        };
      } else if (kind === "products") {
        const priceMinor = hundredths(f.price),
          taxBps = hundredths(f.tax);
        if (priceMinor < 0 || taxBps < 0 || taxBps > 10000)
          throw Error("Check price and tax. Use up to two decimal places and a rate from 0 to 100.");
        operation = "save-product";
        values = { name: f.name ?? "", sku: f.sku ?? "", unit: f.unit ?? "", priceMinor, taxBps };
      } else {
        operation = "save-lines";
        values = {
          ...inputLines(
            action === "copy"
              ? edit.lines.map((l, i) => ({ ...l, id: copyId(edit.id, i, l.id) }))
              : edit.lines,
          ),
          title: f.title ?? "",
          validThrough: action === "copy" ? "" : (f.validThrough ?? ""),
          terms: f.terms ?? "",
          customerId: f.customerId ?? "",
          customerRevision: Number(f.customerRevision || 0),
        };
      }
      const create = action === "copy" || action === "duplicate";
      const key = JSON.stringify([operation, edit.id, edit.revision, action, values]);
      if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
      const requestId = retry.current.id;
      const cmd: DataRequest = {
        kind: "command",
        version: 2,
        operation,
        input: values,
        requestId,
        id: create ? requestId : edit.id,
        revision: create ? 0 : edit.revision,
      };
      ask(undefined);
      const result = await read(() => bridge.data(cmd));
      const saved = result.rows[0];
      if (result.error) {
        report(result.message ?? "Check the saved data.");
        if (result.error === "conflict" && saved) compare(saved);
        return;
      }
      if (!saved) throw Error();
      retry.current = undefined;
      copied.current.clear();
      selectLine("");
      clear();
      if (parent) {
        selectCustomer(parent, saved);
        return;
      }
      if (kind === "setup") {
        setBranch(saved);
        leave();
      } else if (action === "archive") {
        leave();
      } else {
        setEdit(entry(kind, saved));
        focus("heading");
      }
      reload((n) => n + 1);
      notice(
        action === "archive"
          ? "Archived"
          : action === "duplicate" || action === "copy"
            ? "New draft saved locally"
            : "Saved locally",
      );
    });
  }
  function history(revision: number) {
    if (!edit) return;
    void run(async () => {
      const r = (await read(() => get(edit.kind, edit.id, revision))).rows[0];
      if (!r) throw Error();
      setEdit({ ...entry(edit.kind, r), historic: true });
    });
  }
  useEffect(() => {
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape" && !prompt && !decision && edit && !pending) {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });
  const f = edit?.fields ?? {};
  const customer = sources["customers/" + f.customerId];
  const status = edit?.kind === "drafts" ? statusLabel(f) : "";
  const frozen = !!status && status !== "Draft";
  const view = frozen || !canEdit || !!edit?.historic || !!edit?.original?.values.archived;
  function perform(op: Operation) {
    if (!edit?.original || changed || edit.historic || !canEdit) return;
    const current = edit.original;
    const input: DataValues =
      op === "review-submit" || op === "review-approve"
        ? referenceInputs(current.values)
        : op.startsWith("document-")
          ? {}
          : { detail: detail.trim() };
    decide(undefined);
    void run(async () => {
      const key = JSON.stringify([op, current.id, current.revision, input]);
      if (retry.current?.key !== key) retry.current = { key, id: crypto.randomUUID() };
      const result = await read(() =>
        bridge.data({
          kind: "command",
          version: 2,
          id: current.id,
          revision: current.revision,
          operation: op,
          input,
          requestId: retry.current?.id ?? "",
        }),
      );
      retry.current = undefined;
      if (result.error) {
        report(result.message || "Action failed.");
        if (result.error === "conflict" && result.rows[0]) compare(result.rows[0]);
        reload((n) => n + 1);
      } else if (op.startsWith("document-"))
        notice(result.message || "Check the destination before trying again.");
      else if (result.rows[0]) {
        setEdit(entry("drafts", result.rows[0]));
        notice("Saved locally");
        reload((n) => n + 1);
      }
      focus(op.startsWith("document-") || (op === "review-approve" && result.error) ? op : "heading");
    });
  }
  function action(op: Operation) {
    const immediate = op.startsWith("document-") || op === "review-approve" || op === "review-submit";
    return (
      <button
        key={op}
        id={op}
        type="button"
        style={op === "review-approve" || op === "review-submit" ? primary : button}
        disabled={pending || changed || !!conflict}
        onClick={() => {
          if (immediate) perform(op);
          else {
            describe("");
            decide(op);
          }
        }}
      >
        {actions[op]}
      </button>
    );
  }
  function set(k: string, value: string) {
    if (edit) setEdit({ ...edit, fields: { ...edit.fields, [k]: value } });
    notice("");
    report("");
  }
  function changeLines(lines: Line[], next = selected) {
    if (!edit || view || pending) return;
    setEdit({ ...edit, lines });
    selectLine(next);
    report("");
    notice("");
  }
  function chooseProduct(id = "") {
    selectLine(id);
    skip(0);
    find("");
    suggest(undefined);
    ask("product");
  }
  function addProduct(r: DataRow) {
    if (!edit) return;
    const old = edit.lines.find((l) => l.id === selected);
    const item = product(r, old ?? service(crypto.randomUUID()));
    changeLines(
      old ? edit.lines.map((l) => (l.id === item.id ? item : l)) : [...edit.lines, item],
      item.id,
    );
    ask(undefined);
    focus("line-" + (old ? edit.lines.indexOf(old) : edit.lines.length) + "-quantity");
  }
  function field(
    k: string,
    title: string,
    max: number,
    required = false,
    type = "text",
    locked = false,
  ) {
    const props = {
      id: k,
      dir: type === "date" ? "ltr" : "auto",
      value: f[k] ?? "",
      required,
      maxLength: max,
      readOnly: view || locked,
      style: input,
    };
    return (
      <label htmlFor={k} style={{ display: "grid", gap: 6 }}>
        <span style={caption}>
          {title}
          {required ? " *" : ""}
        </span>
        {type === "textarea" ? (
          <textarea {...props} rows={3} onChange={(e) => set(k, e.target.value)} />
        ) : (
          <input {...props} type={type} onChange={(e) => set(k, e.target.value)} />
        )}
      </label>
    );
  }
  function pick(k: string, title: string, options: string[], locked = false) {
    return (
      <label style={{ display: "grid", gap: 6 }}>
        <span style={caption}>{title}</span>
        <select style={input} value={f[k]} disabled={locked} onChange={(e) => set(k, e.target.value)}>
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </label>
    );
  }
  function tabs(kind: Kind) {
    show(undefined);
    setTab(kind);
    search("");
    paginate(0);
    include(false);
    clear();
  }
  function pager(index: number, more: boolean, jump: (n: number) => void) {
    if (!index && !more) return null;
    return (
      <div style={{ ...row, justifyContent: "end", marginTop: 12 }}>
        <button type="button" style={button} disabled={!index} onClick={() => jump(index - 1)}>
          Previous
        </button>
        Page {index + 1}
        <button type="button" style={button} disabled={!more} onClick={() => jump(index + 1)}>
          Next
        </button>
      </div>
    );
  }
  return (
    <main
      style={{
        padding: "24px clamp(20px,4vw,45px)",
        font: "14px/1.5 system-ui,sans-serif",
        color: ink,
        overflowWrap: "anywhere",
        maxWidth: 1080,
        margin: "auto",
      }}
    >
      <div style={{ ...spread, marginBottom: 18 }}>
        <div style={row}>
          <span style={{ ...tag, fontSize: 13 }}>Sales</span>
          <span style={caption}>{branch ? String(branch.values.seller) : "Branch setup"}</span>
          {access === "read" && <b>Read only</b>}
        </div>
        {owner && !edit && branch && (
          <button type="button" style={button} onClick={() => open("setup", branch)}>
            Branch setup
          </button>
        )}
      </div>
      {err && (
        <p role="alert" style={{ color: alert, fontWeight: 550 }}>
          {err}
        </p>
      )}
      {message && (
        <p role="status" style={{ color: accent }}>
          {message}
        </p>
      )}
      {edit ? (
        <form
          onFocusCapture={(event) => {
            if (event.target.matches("input,textarea,select")) lastField.current = event.target;
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!view) save();
          }}
        >
          <div
            style={{
              ...spread,
              marginBottom: 20,
              position: "sticky",
              top: 0,
              zIndex: 2,
              background: bg,
              paddingBlock: 8,
            }}
          >
            <div style={row}>
              <button type="button" style={button} onClick={close} disabled={pending}>
                {parent ? "Cancel" : "Close"}
              </button>
              <h1 id="heading" tabIndex={-1} style={titleStyle}>
                {frozen
                  ? "Quotation"
                  : edit.kind === "setup"
                    ? "Branch setup"
                    : (view ? "View " : edit.revision ? "Edit " : "New ") + single[edit.kind]}
              </h1>
              {edit.revision > 0 && <span style={caption}>Revision {edit.revision}</span>}
            </div>
            {!view && (
              <button style={primary} type="submit" disabled={pending || !!conflict}>
                {pending
                  ? "Saving…"
                  : edit.kind === "setup"
                    ? "Save setup"
                    : "Save " + single[edit.kind]}
              </button>
            )}
          </div>
          {edit.kind === "drafts" && edit.original && (
            <section style={{ ...panel, marginBottom: 14, display: "grid", gap: 10 }}>
              <div style={spread}>
                <div style={row}>
                  <span style={tag}>{status}</span>
                  <strong>{f.reference}</strong>
                  <span style={caption}>Local only</span>
                </div>
                <bdi dir="ltr" style={{ color: accent, fontWeight: 700 }}>
                  {!changed && f.currency + " " + decimal(listedTotal(edit.original.values))}
                </bdi>
              </div>
              {f.lastAction && (
                <small style={{ ...caption, overflowWrap: "anywhere" }}>
                  {actions[f.lastAction as Operation] || "Draft saved"} · {f.actionAt} · {f.actorId}
                </small>
              )}
              {f.actionDetail && <bdi style={{ overflowWrap: "anywhere" }}>{f.actionDetail}</bdi>}
              {canEdit && !edit.historic && !changed && (
                <div style={row}>
                  {status === "Draft" && action("review-submit")}
                  {status === "In review" && owner && (
                    <>
                      {action("review-return")}
                      {action("review-approve")}
                    </>
                  )}
                  {["Approved", "Sent", "Accepted"].includes(status) && (
                    <>
                      {action("document-preview")}
                      {action("document-pdf")}
                      {action("document-print")}
                    </>
                  )}
                  {status === "Approved" && action("issue-send")}
                  {status === "Sent" && (
                    <>
                      {action("issue-accept")}
                      {action("issue-decline")}
                    </>
                  )}
                  {owner && ["Approved", "Sent", "Expired"].includes(status) && action("issue-void")}
                </div>
              )}
            </section>
          )}
          {conflict && (
            <section style={{ ...panel, marginBottom: 16 }}>
              <b>Current version · Revision {conflict.revision}</b>
              {edit.kind === "drafts" && (
                <div>
                  Saved total ·{" "}
                  <bdi dir="ltr">
                    {String(conflict.values.currency)} {decimal(listedTotal(conflict.values))}
                  </bdi>
                </div>
              )}
              <p dir="auto" style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>
                {conflict.values.title
                  ? [
                      conflict.values.title,
                      conflict.values.customerName,
                      conflict.values.customerCode,
                      conflict.values.validThrough,
                      conflict.values.terms,
                    ]
                      .filter(Boolean)
                      .join(" · ")
                  : Object.values(conflict.values).filter(Boolean).join(" · ")}
              </p>
              <div style={row}>
                <button
                  type="button"
                  style={button}
                  onClick={() => {
                    setEdit(entry(edit.kind, conflict));
                    clear();
                  }}
                >
                  Reload current
                </button>
                {edit.kind === "drafts" && (
                  <button type="button" style={button} onClick={() => save("copy")}>
                    Copy my changes to a new draft
                  </button>
                )}
              </div>
            </section>
          )}
          <fieldset disabled={pending} style={{ ...panel, display: "grid", gap: 18, margin: 0 }}>
            {edit.kind === "setup" ? (
              <>
                <h2 style={{ margin: 0, fontSize: 17 }}>Seller details</h2>
                {field("seller", "Seller name", 120, true)}
                {field("address", "Seller address", 400, true, "textarea")}
                <div style={grid}>
                  {field("prefix", "Reference prefix", 16, true, "text", !!branch?.values.locked)}
                  {pick(
                    "currency",
                    "Currency",
                    currencies,
                    !!(branch?.values.locked || branch?.values.priced),
                  )}
                  {pick("zone", "Time zone", zones)}
                </div>
                <small style={caption}>
                  Currency locks with the first product or draft. The prefix locks with the first draft.
                </small>
              </>
            ) : edit.kind === "customers" ? (
              <>
                <div style={grid}>
                  {field("name", "Customer name", 120, true)}
                  {field("code", "Customer code", 32, true)}
                </div>
                {field("address", "Address", 400, false, "textarea")}
                {field("email", "Email", 254, false, "email")}
              </>
            ) : edit.kind === "products" ? (
              <>
                <div style={grid}>
                  {field("name", "Product name", 120, true)}
                  {field("sku", "SKU", 32, true)}
                </div>
                <div style={grid}>
                  {field("unit", "Unit", 32, true)}
                  {field("price", "Unit price (" + branch?.values.currency + ")", 9, true)}
                  {field("tax", "Default tax (%)", 6, true)}
                </div>
              </>
            ) : (
              <>
                <div style={grid}>
                  {field("title", "Title", 120, true)}
                  {field("validThrough", "Valid through", 10, false, "date")}
                </div>
                <div>
                  <span style={caption}>Customer</span>
                  <div style={{ ...spread, marginTop: 5 }}>
                    <bdi style={{ overflowWrap: "anywhere" }}>
                      {f.customerId
                        ? [f.customerCode, f.customerName, f.customerAddress].filter(Boolean).join(" · ")
                        : "No customer selected"}
                    </bdi>
                    {!view && (
                      <div style={row}>
                        <button
                          type="button"
                          id="choose"
                          style={button}
                          onClick={() => {
                            skip(0);
                            find("");
                            ask("choose");
                          }}
                        >
                          Choose customer
                        </button>
                        <button
                          type="button"
                          style={button}
                          id="quick"
                          onClick={() => {
                            keep(edit);
                            clear();
                            setEdit(entry("customers"));
                            focus("name");
                          }}
                        >
                          New customer
                        </button>
                        {f.customerId && (
                          <button type="button" style={button} onClick={() => selectCustomer(edit)}>
                            Clear
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {f.customerId &&
                  customer !== undefined &&
                  (!customer || customer.revision !== Number(f.customerRevision)) && (
                    <aside style={{ ...panel, background: soft, overflowWrap: "anywhere" }}>
                      <b>Customer changed</b>
                      <div>
                        Saved ·{" "}
                        <bdi>{[f.customerCode, f.customerName, f.customerAddress].join(" · ")}</bdi>
                      </div>
                      <div>
                        Current · <bdi>{customer ? label(customer.values) : "Unavailable"}</bdi>
                      </div>
                      {!customer || customer.values.archived ? (
                        <strong>Archived or unavailable. Choose a replacement before submission.</strong>
                      ) : (
                        !view && (
                          <button
                            type="button"
                            style={button}
                            onClick={() => selectCustomer(edit, customer)}
                          >
                            Refresh customer
                          </button>
                        )
                      )}
                    </aside>
                  )}
                <Lines
                  lines={edit.lines}
                  selected={selected}
                  select={selectLine}
                  change={changeLines}
                  choose={chooseProduct}
                  sources={sources}
                  view={view}
                  currency={String(f.currency || branch?.values.currency)}
                />
                {field("terms", "Customer terms", 2000, false, "textarea")}
                <div style={spread}>
                  <span style={tag}>
                    {status} · {f.currency || branch?.values.currency}
                  </span>
                  {!edit.historic && (f.customerId || edit.lines.some((line) => line.ref)) && (
                    <button style={button} type="button" onClick={() => reload((n) => n + 1)}>
                      Check sources
                    </button>
                  )}
                  <span style={caption}>{f.reference || "No quotation number assigned"}</span>
                </div>
              </>
            )}
          </fieldset>
          <div style={{ ...spread, marginTop: 16 }}>
            <small style={caption}>
              {dirty(edit)
                ? "Unsaved changes"
                : edit.historic
                  ? "Saved history"
                  : view
                    ? "Read only"
                    : edit.revision
                      ? "Saved locally"
                      : "* Required"}
            </small>
            {edit.revision > 0 && !changed && !pending && (
              <div style={row}>
                {edit.revision > 1 && (
                  <button style={button} type="button" onClick={() => history(edit.revision - 1)}>
                    Previous revision
                  </button>
                )}
                {edit.historic && (
                  <button
                    style={button}
                    type="button"
                    onClick={() =>
                      void run(async () => {
                        const current = (await read(() => get(edit.kind, edit.id))).rows[0];
                        if (current) setEdit(entry(edit.kind, current));
                      })
                    }
                  >
                    Latest revision
                  </button>
                )}
                {canEdit && !edit.historic && edit.kind === "drafts" && (
                  <button style={button} type="button" onClick={() => ask("duplicate")}>
                    Duplicate as draft
                  </button>
                )}
                {!view && owner && ["customers", "products"].includes(edit.kind) && (
                  <button style={button} type="button" onClick={() => ask("archive")}>
                    Archive
                  </button>
                )}
              </div>
            )}
          </div>
        </form>
      ) : !access ? (
        <p>Opening Sales…</p>
      ) : !branch ? (
        <section style={panel}>
          <h1 style={titleStyle}>Set up Sales</h1>
          <p>
            {owner
              ? "Add your seller details and choose the currency for this branch."
              : "Ask the workspace owner to set up this branch."}
          </p>
          {owner && (
            <button type="button" style={primary} onClick={() => open("setup")}>
              Set up branch
            </button>
          )}
        </section>
      ) : (
        <>
          <nav style={{ ...row, borderBottom: "1px solid " + border, gap: 20, marginBottom: 21 }}>
            {(["drafts", "customers", "products"] as const).map((k) => (
              <button
                type="button"
                key={k}
                style={{
                  ...button,
                  padding: "10px 0",
                  background: "none",
                  border: 0,
                  borderRadius: 0,
                  borderBottom: "2px solid " + (tab === k ? accent : "transparent"),
                  color: tab === k ? accent : muted,
                }}
                aria-current={tab === k ? "page" : undefined}
                onClick={() => tabs(k)}
              >
                {names[k]}
              </button>
            ))}
          </nav>
          <div style={spread}>
            <h1 style={titleStyle} id="heading" tabIndex={-1}>
              {tab === "drafts" ? "Quotation drafts" : names[tab]}
            </h1>
            {canEdit && (
              <button type="button" id="create" style={primary} onClick={() => open(tab)}>
                New {single[tab]}
              </button>
            )}
          </div>
          <div style={{ ...spread, margin: "17px 0" }}>
            <input
              style={{ ...input, maxWidth: 370 }}
              dir="auto"
              type="search"
              placeholder={"Search " + names[tab].toLowerCase()}
              aria-label={"Search " + names[tab].toLowerCase()}
              value={query}
              maxLength={120}
              onChange={(e) => {
                search(e.target.value);
                paginate(0);
              }}
            />
            {tab !== "drafts" && (
              <label style={row}>
                <input
                  type="checkbox"
                  checked={archived}
                  onChange={(e) => {
                    include(e.target.checked);
                    paginate(0);
                  }}
                />
                Include archived
              </label>
            )}
          </div>
          <div style={{ ...panel, padding: 0, overflow: "hidden" }}>
            {!results ? (
              <p style={{ padding: 15 }}>Loading…</p>
            ) : !results.rows.length ? (
              <div style={{ padding: 42, textAlign: "center", color: muted }}>
                <b>
                  {query
                    ? "No matches"
                    : "No " + (tab === "drafts" ? "drafts" : names[tab].toLowerCase()) + " yet"}
                </b>
                <div>
                  {query
                    ? "Try a different search."
                    : canEdit
                      ? "Choose New " + single[tab] + " to get started."
                      : "Saved entries appear here."}
                </div>
              </div>
            ) : (
              results.rows.map(({ values: v, ...r }, idx) => (
                <button
                  type="button"
                  id={r.id}
                  key={r.id}
                  style={{
                    ...button,
                    ...spread,
                    width: "100%",
                    whiteSpace: "normal",
                    textAlign: "start",
                    border: 0,
                    borderRadius: 0,
                    borderTop: idx ? "1px solid " + border : "none",
                    padding: "16px 18px",
                    overflowWrap: "anywhere",
                  }}
                  onClick={() => open(tab, { ...r, values: v })}
                >
                  <span style={{ display: "grid", gap: 4, flex: "1 1 220px" }}>
                    <bdi style={{ fontSize: 15 }}>{String(v.title ?? v.name)}</bdi>
                    <bdi style={caption}>
                      {tab === "drafts"
                        ? [v.customerCode, v.customerName].filter(Boolean).join(" · ") || "No customer"
                        : tab === "products"
                          ? v.sku + " · " + v.unit
                          : [v.code, v.address].filter(Boolean).join(" · ")}
                    </bdi>
                  </span>
                  {tab === "drafts" ? (
                    <>
                      <span style={caption}>
                        {v.validThrough ? "Valid through " + v.validThrough : "No expiry"} ·{" "}
                        {new Date(r.updated).toLocaleDateString()}
                      </span>
                      <bdi dir="ltr" style={{ fontVariantNumeric: "tabular-nums" }}>
                        {String(v.currency)} {decimal(listedTotal(v))}
                      </bdi>
                      <span style={tag}>
                        {String(v.reference || "")} {statusLabel(v)}
                      </span>
                    </>
                  ) : (
                    <>
                      {tab === "products" && (
                        <span>
                          {String(branch.values.currency)} {decimal(v.priceMinor)}
                        </span>
                      )}
                      {v.archived === true && <span style={tag}>Archived</span>}
                    </>
                  )}
                  <span aria-hidden="true" style={{ fontSize: 22, color: muted }}>
                    ›
                  </span>
                </button>
              ))
            )}
          </div>
          {results && pager(page, results.more, paginate)}
        </>
      )}
      {decision && (
        <Dialog title={actions[decision]} close={() => decide(undefined)}>
          <p>
            <bdi>
              {f.reference || f.title} · {f.customerName}
            </bdi>
          </p>
          <label style={{ display: "grid", gap: 6 }}>
            {decision === "issue-send"
              ? "Delivery channel"
              : decision === "review-return" || decision === "issue-void"
                ? "Reason (required)"
                : "Note (optional)"}
            <textarea
              id="decision-detail"
              style={input}
              rows={3}
              value={detail}
              maxLength={decision === "issue-send" ? 80 : 500}
              onChange={(e) => describe(e.target.value)}
            />
          </label>
          <div style={{ ...row, marginTop: 16, justifyContent: "end" }}>
            <button type="button" style={button} onClick={() => decide(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              style={primary}
              disabled={
                !detail.trim() && ["issue-send", "review-return", "issue-void"].includes(decision)
              }
              onClick={() => perform(decision)}
            >
              Confirm {actions[decision].toLowerCase()}
            </button>
          </div>
        </Dialog>
      )}
      {(prompt === "choose" || prompt === "product") && edit ? (
        <Dialog title={prompt === "product" ? "Choose product" : "Choose customer"} close={cancelPrompt}>
          <input
            style={input}
            aria-label={prompt === "product" ? "Find product" : "Find customer"}
            placeholder={prompt === "product" ? "Search name or SKU" : "Search name, code or address"}
            value={term}
            maxLength={120}
            onChange={(e) => {
              find(e.target.value);
              skip(0);
            }}
          />
          <div style={{ marginBlock: 12, padding: 5, maxHeight: "40vh", overflow: "auto" }}>
            {choices?.rows.map((r) => (
              <button
                type="button"
                key={r.id}
                style={{
                  ...button,
                  width: "100%",
                  textAlign: "start",
                  whiteSpace: "normal",
                  overflowWrap: "anywhere",
                  marginBottom: 6,
                }}
                onClick={() => (prompt === "product" ? addProduct(r) : selectCustomer(edit, r))}
              >
                <bdi>
                  {prompt === "product"
                    ? [
                        r.values.sku,
                        r.values.name,
                        decimal(r.values.priceMinor) + " / " + r.values.unit,
                      ].join(" · ")
                    : label(r.values)}
                </bdi>
              </button>
            ))}
            {choices &&
              !choices.rows.length &&
              (prompt === "product" ? "No active products" : "No active customers")}
          </div>
          {choices && pager(offset, choices.more, skip)}
          <button type="button" style={button} onClick={cancelPrompt}>
            Cancel
          </button>
        </Dialog>
      ) : (
        prompt &&
        prompt !== "choose" &&
        prompt !== "product" && (
          <Dialog
            title={
              prompt === "discard"
                ? "Discard unsaved changes?"
                : prompt === "archive"
                  ? "Archive this entry?"
                  : "Duplicate this draft?"
            }
            close={cancelPrompt}
          >
            <p>
              {prompt === "discard"
                ? "The saved version will stay unchanged."
                : prompt === "archive"
                  ? "Existing history stays available. New selections will exclude this entry."
                  : "The copy keeps prices, customer and terms, assigns new lines and clears the validity date."}
            </p>
            <div style={{ ...row, justifyContent: "end" }}>
              <button type="button" style={button} onClick={cancelPrompt}>
                {prompt === "discard" ? "Keep editing" : "Cancel"}
              </button>
              <button
                type="button"
                style={primary}
                onClick={() => (prompt === "discard" ? leave() : save(prompt))}
              >
                {prompt === "discard"
                  ? "Discard"
                  : prompt === "archive"
                    ? "Confirm archive"
                    : "Create copy"}
              </button>
            </div>
          </Dialog>
        )
      )}
    </main>
  );
}
const mount = document.getElementById("app");
if (!mount) throw Error("Host mount unavailable");
const root = createRoot(mount);
if (document.documentElement.dataset.preview !== "true") root.render(<Sales />);
bridge.ready();
