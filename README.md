# Tabliqo Sales

Customers, products, quotations, approvals and document output. No other Tabliqo application is required.

The application ID is `com.tabliqo.sales`. Edit [the application](app/). This example installs its development tools from public npm and builds without a platform checkout.

## Development

Use Node 24.18 or later and npm 11.16. Run from the repository root.

```sh
npm ci --ignore-scripts
npm test
```

Tests run strict TypeScript checks, build the app and verify a package with a disposable key. The custom React screen and controlled backend require a compatible, explicitly provisioned macOS development host. The host enforces permissions and owns storage.

## Local packaging

Run `npm run init` once for a disposable development identity, then `npm run package`. The signed archive goes to `out/`. Keep `.keys/` private. Use the original publisher identity for upgrades and increment the version in the manifest and package.json for changed releases. A test signature does not authorize installation.
