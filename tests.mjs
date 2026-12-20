import sales from "./dist/backend.js";
import { price, service } from "./dist/pricing.js";
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const read = file => JSON.parse(readFileSync(file, "utf8"));
const cli = (...args) => execFileSync(process.execPath, ["node_modules/@tabliqo/cli/dist/index.js", ...args]);
const meta = read("package.json");
const manifest = read("app/manifest.json");
test("Sales uses the public SDK packages from one release", () => {
  const { packages } = read("package-lock.json");
  const version = meta.devDependencies["@tabliqo/sdk"];
  assert.match(version, /^\d+\.\d+\.\d+$/);
  for (const name of ["sdk", "contracts", "cli"]) {
    const id = "@tabliqo/" + name;
    const entry = packages["node_modules/" + id];
    assert.equal(meta.devDependencies[id], version);
    assert.equal(entry.version, version);
    assert.equal(entry.resolved, `https://registry.npmjs.org/${id}/-/${name}-${version}.tgz`);
    assert.match(entry.integrity, /^sha512-/);
    assert.equal(read("node_modules/" + id + "/package.json").version, version);
  }
});

test("package identity matches the signed application", () => {
  assert.equal(manifest.id, meta.name);
  assert.equal(manifest.version, meta.version);
  const dir = mkdtempSync(join(tmpdir(), "tabliqo-test-"));
  try {
    cli("keygen", dir, manifest.publisher, manifest.id.slice(0, manifest.id.lastIndexOf(".") + 1));
    cli("bundle-app", "app", dir, dir);
    cli("verify", join(dir, manifest.id + "-" + manifest.version + ".tabapp"), join(dir, "trust.json"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Studio setup totals include line-level rounding", () => {
  const line = (description, quantity, price, discount, tax) => ({
    ...service(crypto.randomUUID()), description, quantity, price, discount, tax
  });
  const { summary } = price([
    line("Oak desk", "3", "250", "10", "7.5"),
    line("Task lamp", "2", "45", "0", "7.5"),
    line("Installation", "1.5", "80", "0", "0"),
  ]);
  assert.deepEqual(summary, { rule: 1, gross: "96000", discount: "7500", net: "88500", tax: "5738", total: "94238" });
  assert.throws(() => price([line("Invalid", "1", "1.001", "0", "0")]));
});
test("setup is required to enter a customer", () => {
  assert.deepEqual(sales({ kind: "health" }), { ready: true });
  assert.match(sales({kind:"command",operation:"save-customer",input:{},reads:{}}).error,/set up/);
});
