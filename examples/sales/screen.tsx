import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { DataBridge, DataRequest, DataReply, DataRow, DataValues } from "@tabliqo/sdk";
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
document.body.style.margin = "0";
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
  original?: DataRow;
  historic?: boolean;
};
const label = (v: DataValues) => [v.code, v.name, v.address].filter(Boolean).join(" · ");
const decimal = (n: unknown) => String(n).padStart(3, "0").replace(/(..)$/, ".$1");
function hundredths(value: string) {
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(value)) return -1;
  const [whole, fraction = ""] = value.split(".");
  return Number(whole + fraction.padEnd(2, "0"));
}
function entry(kind: Kind, r?: DataRow): Entry {
  const v = r?.values ?? {};
  const fields: Record<string, string> = {};
  for (const [k, value] of Object.entries(v)) fields[k] = String(value);
  if (kind === "setup" && !r) Object.assign(fields, { currency: "USD", prefix: "MAIN", zone: "UTC" });
  if (kind === "products")
    Object.assign(fields, { price: decimal(v.priceMinor ?? 0), tax: decimal(v.taxBps ?? 0) });
  return {
    kind,
    id: r?.id ?? (kind === "setup" ? "singleton" : crypto.randomUUID()),
    revision: r?.revision ?? 0,
    fields,
    initial: JSON.stringify(fields),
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
    el.showModal();
    return () => el.close();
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
function Sales() {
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
  const [prompt, ask] = useState<"discard" | "archive" | "choose" | "duplicate">();
  const [choices, suggest] = useState<DataReply>(),
    [term, find] = useState(""),
    [offset, skip] = useState(0);
  const [refresh, reload] = useState(0);
  const lastField = useRef<HTMLElement | null>(null);
  const restoreRow = useRef("");
  const disabled = useRef(false),
    opener = useRef<HTMLElement | null>(null),
    retry = useRef<{ key: string; id: string } | undefined>(undefined);
  const owner = access === "owner",
    canEdit = owner || access === "write";
  const dirty = (e?: Entry) => !!e && JSON.stringify(e.fields) !== e.initial;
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
  useEffect(() => {
    if (prompt !== "choose") return;
    let live = true;
    suggest(undefined);
    const timer = setTimeout(() => {
      read(() => list("customers", term, offset))
        .then((r) => {
          if (live) suggest(r);
        })
        .catch(() => {
          if (live) {
            ask(undefined);
            report("Customer search unavailable.");
          }
        });
    }, 120);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [prompt, term, offset]);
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
    setEdit(entry(kind, r));
    focus("heading");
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
        operation = "save-draft";
        values = {
          title: f.title ?? "",
          validThrough: f.validThrough ?? "",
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
      if (e.key === "Escape" && !prompt && edit && !pending) {
        e.preventDefault();
        close();
      }
    }
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  });
  const f = edit?.fields ?? {};
  const view = !canEdit || !!edit?.historic || !!edit?.original?.values.archived;
  function set(k: string, value: string) {
    if (edit) setEdit({ ...edit, fields: { ...edit.fields, [k]: value } });
    notice("");
    report("");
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
      dir: "auto",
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
          <div style={{ ...spread, marginBottom: 20 }}>
            <div style={row}>
              <button type="button" style={button} onClick={close} disabled={pending}>
                {parent ? "Cancel" : "Close"}
              </button>
              <h1 id="heading" tabIndex={-1} style={titleStyle}>
                {edit.kind === "setup"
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
          {conflict && (
            <section style={{ ...panel, marginBottom: 16 }}>
              <b>Current version · Revision {conflict.revision}</b>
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
                {field("terms", "Customer terms", 2000, false, "textarea")}
                <div style={spread}>
                  <span style={tag}>Draft · {f.currency || branch?.values.currency}</span>
                  <span style={caption}>No quotation number assigned</span>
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
                {!view && edit.kind === "drafts" && (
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
                      <span style={tag}>Draft</span>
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
      {prompt === "choose" && edit ? (
        <Dialog title="Choose customer" close={cancelPrompt}>
          <input
            autoFocus
            style={input}
            aria-label="Find customer"
            placeholder="Search name, code or address"
            value={term}
            maxLength={120}
            onChange={(e) => {
              find(e.target.value);
              skip(0);
            }}
          />
          <div style={{ marginBlock: 12, maxHeight: "40vh", overflow: "auto" }}>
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
                onClick={() => selectCustomer(edit, r)}
              >
                <bdi>{label(r.values)}</bdi>
              </button>
            ))}
            {choices && !choices.rows.length && "No active customers"}
          </div>
          {choices && pager(offset, choices.more, skip)}
          <button type="button" style={button} onClick={cancelPrompt}>
            Cancel
          </button>
        </Dialog>
      ) : (
        prompt &&
        prompt !== "choose" && (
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
                  : "The copy keeps the customer and terms and clears the validity date."}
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
