# Neon for Tabularis (preview)

A native Neon workspace for the Tabularis desktop database client: PostgreSQL,
branches, Auth, file storage, Functions, live queries and the AI Gateway, whose
models can also power the SQL assistant of Tabularis.

**This is a preview.** Version 0.5 requires **Tabularis 0.33.0+** and host sandbox
API **0.4.1**. Using Neon as the AI provider needs a Tabularis version newer than
0.37; earlier versions ignore that part and keep everything else working. `CORE_INTEGRATION.json` pins the compatible source revision used in CI.

**Observed activation delay:** Live SDK and independent HTTP tests confirmed that
Neon can report a new deployment as completed/active while requests still execute
the previous code and environment. In the tested scope, the new revision became
active after roughly two minutes. Deployment acceptance remains separate from
runtime verification: use an explicit safe test endpoint and a unique nonsecret
response marker, then retry after propagation if necessary. The plugin does not
delete and recreate existing Functions to conceal this delay.

The registry classifies this package as **Cloud**. It retains the executable
JSON-RPC database driver contract for SQL and metadata operations. The supporting
Core build accepts `kind: cloud`; older hosts reject that package kind.

## Installation

Native packages target **Windows, macOS and Linux**, each on **x64 and ARM64**.
Use **Node.js 22+** with the same architecture as Tabularis and install the matching
ZIP (for example, x64 Node for an x64 Tabularis build on ARM hardware).
Runtime dependencies are included; Node itself is not bundled.
Each package contains its own native Function compiler, so ZIPs cannot be reused
across targets. Published targets pass native runtime tests and an extracted-package
smoke test in CI before release.

Download the ZIP and standalone `.tabularium` from
[GitHub Releases](https://github.com/TabularisDB/neon-plugin/releases).
Use the compatible Core build, then install the driver using Tabularis's plugin
installer. An ordinary PostgreSQL connection remains available through the
PostgreSQL driver when provider management is not needed.

Choose **Add Connection → Neon**. Reuse an installed Neon CLI 8.15.1+ 8.x profile,
or connect with a Neon account API key. Select organization, project, branch,
database and role. Partner OAuth credentials are not yet configured.

The CLI profile reference is stored in the host secret store; the CLI owns token
refresh. Keys and database passwords are write-only and never returned to the
plugin UI. CLI login runs on the Tabularis host, also in web mode.

## Features and current limits

- **PostgreSQL:** SQL, metadata, CRUD, EXPLAIN, views and routine inspection.
  Table/column DDL controls are disabled. Single-query pagination uses a server
  cursor; batches retain their transaction semantics with bounded streaming.
  Results retain at most 10,000 rows and 8 MiB; oversized explicit pages fail
  clearly so exports cannot silently skip rows. Batch streaming can still transfer
  the full result from the database.
- **Branches:** list, create from an explicit parent, rename, open/reuse separate
  connections, and confirm deletion with protection for local bindings.
- **Auth:** search/paginate, inspect users, create identities, change user/admin
  roles and confirm deletion. Auth organization invitations can be created, listed
  and cancelled; Auth administrators can set a new password for a selected user.
  These actions require a separate application Auth login, described below.
  Revoking other users' sessions is not implemented.
- **Storage:** choose a bucket, paginate object listings, upload binary/text files
  up to Neon's 10 GiB object limit, and download originals through a 60-second
  signed attachment URL. Multipart uploads use bounded chunks, support cancellation,
  and clean up abandoned transfers. The text editor retains its 1 MiB UTF-8 preview
  limit; that limit does not apply to file downloads. Writes require confirmation.
- **Functions:** Monaco JS/TS syntax and type diagnostics, compile validation,
  initial deployment, rename, environment patches, GET/POST invocation, available
  logs and deletion. Explicit runtime checks compare a nonsecret response marker
  with the selected deployment and never equate deployment acceptance with activation.
  Original remote source cannot be downloaded. External packages need CLI bundling.
- **Realtime:** start/stop a persistent live-query subscription and see committed
  changes in the results. The server holds the Neon WebSocket; UI polling delivers
  revisions without rerunning the SQL. Results are bounded to 1,000 rows/1 MiB,
  with an explicit error rather than silent truncation. Abandoned leases close
  after one minute. One-off snapshots and wait-for-value queries remain available.
- **AI Gateway:** use the chat models of a branch as the Tabularis AI provider, and
  try them with a test prompt. Test answers are limited to 1,024 tokens; this is a
  limit of the panel, not a Neon quota. See [Tabularis AI](#tabularis-ai).
- **Usage:** scoped consumption and resource caps when the API provides them.
  Missing invoice totals, remaining budget and service allowances are shown as
  unavailable. Organization spending notifications do not imply enforcement.

Importing discovers enabled services without provisioning or rotating them.
Creating Storage/AI service credentials is an explicit opt-in. Disconnecting the
local account does not delete remote resources or invalidate independent SQL
connections.

### Tabularis AI

The plugin adds a **Neon** provider to **Settings → AI**. It uses the AI Gateway
credentials of a saved Neon connection, so there is no separate key to paste and
nothing else to install. Removing the plugin removes the provider too.

1. Enable AI Gateway on the branch in the Neon Console.
2. Add its credentials to the connection: tick **Create scoped credentials** while
   importing a branch, or paste `NEON_AI_GATEWAY_BASE_URL` and
   `NEON_AI_GATEWAY_TOKEN` from the branch's **Connect** dialog into **Setup**.
3. In the connection's **AI Gateway** tab choose **Use this connection**, or pick it
   in **Settings → AI**, then select Neon and a model.

Tabularis sends your prompt and the schema of the current database to the branch
gateway. Usage is billed to the Neon project of that branch. Some models answer with
typed blocks instead of plain text; the plugin reads both, and reports refused, empty
or cut-off answers as errors instead of passing on incomplete SQL. It receives only
the model's reply for this, never the connection or its credentials.

### Auth organization invitations and password reset

Expand **Organization invitations** in the Auth directory, or **Reset user password**
on a user's detail page. Sign in with a user from that branch's application Auth
service and an application origin already allowed in the project's Auth settings.
An existing organization owner/admin can invite members; resetting passwords
requires the Auth `admin` role. This is separate from the Neon Console API key.

The Managed Auth Organization plugin must be enabled for invitations. Email delivery
and the application's invitation-acceptance page follow the project's Auth settings;
an invitation record alone is not proof that an email was sent. See Neon's
[Organization guide](https://neon.com/docs/auth/guides/plugins/organization).

Provider cookies stay in process memory, not plugin UI or settings. The workspace
renews a two-minute lease; abandoned sessions are discarded and sign-out is attempted.
Local sessions have a one-hour hard expiry. Password changes use the documented
[Auth admin API](https://neon.com/docs/auth/guides/plugins/admin), not direct writes
to Auth's internal database tables.

## Screenshots

![Neon services in the Explorer and the overview tab](screenshots/overview.png)
![SQL generated by an AI Gateway model](screenshots/ai-assistant.png)
![AI Gateway test prompt](screenshots/ai-gateway.png)
![Function editor](screenshots/functions.png)
![Storage browser](screenshots/storage.png)

## Build and test

The vendored public SDK tarball pins the compatible Core API types; no private
Core source is required to build these UI bundles.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm --dir ui install --frozen-lockfile --ignore-scripts
pnpm build
pnpm test
pnpm --dir ui typecheck
pnpm package
pnpm test:package
```

The offline sandbox smoke uses the real packaged UI, a built Core server and an
isolated empty home directory. It never links an account or accesses Neon:

```sh
TABULARIS_CORE_ROOT=/path/to/built/tabularis pnpm test:sandbox
```

Install the Core checkout's Playwright Chromium first. Set `CHROME_PATH` only when
using a separately installed Chromium. Test evidence is written under `artifacts/`.

Runtime unit tests include manifest-independent SQL behavior, account isolation,
branch safeguards, environment validation, usage calculations and archive
replacement/credential exclusion. The host-integration tests live in this plugin repository and accept
`TABULARIS_CORE_ROOT` for a compatible Core checkout. Core itself contains only
generic provider APIs and neutral regression fixtures. Live tests create
and remove disposable resources and can incur small provider charges.

Packaging creates a fresh archive with runtime code, dependencies, UI bundles,
locales, manifest, documentation, icon and license. It excludes `.env`, `.neon`,
test captures and the source checkout. Version tags must match `.tabularium`.
Publish `.tabularium` as a standalone release asset as well as inside the ZIP.

`pnpm package` builds for the machine running it. `pnpm test:package` extracts the
ZIP into an isolated directory and checks the real driver and JavaScript/TypeScript
Function compiler without accessing Neon. CI repeats this on all six native targets.
After merging, push a `v<version>` tag matching `.tabularium` to publish a plugin
release with all six tested ZIPs, `default.tabularium` and `SHA256SUMS`. This workflow
does not create a Tabularis Core release.

## License and support

Apache-2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). Derived from Tabularis and
its public plugin SDK. Neon names and marks belong to their respective owners.

[Report a plugin issue](https://github.com/TabularisDB/neon-plugin/issues).

## Host integration tests

Runtime builds are independent of Core source. UI host-component and full web
integration tests use a compatible Core checkout for the renderer and binary:

```sh
# Install the compatible Core checkout first; do not copy this plugin into it.
TABULARIS_CORE_ROOT=/path/to/tabularis pnpm --dir ui test:host
TABULARIS_CORE_ROOT=/path/to/tabularis \
NEON_ACCOUNT_TEST_AUTH_MODE=cli \
NEON_ACCOUNT_TEST_PROJECT_ID=your-test-project \
NEON_ACCOUNT_TEST_BRANCH_ID=br-your-disposable-branch \
NEON_ACCOUNT_TEST_EXPECT_BRANCH_NAME=tabularis-pr1445-live-your-suffix \
NEON_ACCOUNT_TEST_CLI_PROFILE=DEFAULT \
NEON_ACCOUNT_TEST_CLI_CONFIG_DIR=/path/to/neon-config \
node tests/account-host-e2e.mjs
```

Live tests require your explicit Neon account/service configuration and may
create disposable resources. Never run them against an unrelated account. The web
regression is read-only by default. `NEON_ACCOUNT_TEST_FUNCTION_WRITES=1` enables
its own randomly named disposable Function workflow on the explicitly selected
test branch; it never invokes, replaces or deletes other Functions.

`tests/management-e2e.mjs` retains the independent live Branch/Auth regression:
explicit-parent creation, rename, parent/child SQL isolation, exact-name deletion,
and creation, role changes and deletion of one temporary Auth identity. It requires
`NEON_MANAGEMENT_TEST_ALLOW_MUTATIONS=1`, an explicit test API key in
`NEON_MANAGEMENT_TEST_API_KEY` or a named `NEON_MANAGEMENT_TEST_CLI_PROFILE`
with `NEON_MANAGEMENT_TEST_CLI_CONFIG_DIR`, plus explicit
`NEON_MANAGEMENT_TEST_PROJECT_ID`, `NEON_MANAGEMENT_TEST_BRANCH_ID` and
`NEON_MANAGEMENT_TEST_EXPECT_BRANCH_NAME`. The name must start with `tabularis-`
and match a nondefault, unprotected branch with Auth enabled, `neondb` and
`neondb_owner`. Cleanup removes only its random test table, child branch and user.
Function activation is covered by the separate diagnostic below and the current
sandbox web regression above.

## Running with tabularis web

The same packaged plugin runs in desktop and web. Install Node.js 22+ and the
plugin on the server. CLI sign-in belongs to that server; select its profile
explicitly, with `NEON_CONFIG_DIR` pointing to the server-side CLI configuration
when needed. The browser never receives the stored account token or SQL password.

Password-authenticated deployments require `--allow-high-risk` for provider
account and management operations, which deliberately retain administrator-only
authorization. On headless hosts configure `TABULARIS_SECRET_STORE=file`, a
persistent `TABULARIS_SECRET_STORE_PATH` and a stable `TABULARIS_SECRET_KEY`. Keep
the encryption key securely across restarts; do not generate a new one on every
launch. The local bootstrap mode already grants the launching owner admin access.

The live web regression uses its own password, encrypted secret store, isolated
application directories and explicitly selected disposable Neon branch. It does
not use production defaults or force clicks through clipped UI.

## Disposable Function activation diagnostic

`tests/activation-diagnostic.mjs` requires an explicit disposable project and branch,
plus `NEON_MANAGEMENT_TEST_ALLOW_MUTATIONS=1`, either `NEON_MANAGEMENT_TEST_API_KEY`
or an explicitly selected `NEON_MANAGEMENT_TEST_CLI_PROFILE`,
`NEON_MANAGEMENT_TEST_PROJECT_ID` and `NEON_MANAGEMENT_TEST_BRANCH_ID`. It creates
one temporary Function, tests initial code/environment, a combined update and an
environment-only update through GET and POST, and deletes the temporary Function
in cleanup. It never implicitly selects a saved profile or credentials. A named CLI profile
is reused only when explicitly requested. Each phase waits up to 180 seconds for
the expected runtime response; `NEON_MANAGEMENT_TEST_PROPAGATION_MS` can configure
a bounded window up to 300 seconds. Do not use
production secrets as expected response markers. Run only against your chosen
disposable scope; the diagnostic can incur provider charges.
