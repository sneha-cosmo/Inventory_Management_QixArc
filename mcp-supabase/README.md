# InvPredict Supabase MCP

The Supabase MCP and its monitoring agent require Node.js 22.12 or newer. They run on the workstation. Claude Desktop launches `dist/server.mjs` over stdio, while `dist/monitor.mjs` starts a separate instance of the same server to verify an actual process, MCP session and Supabase connection. The monitoring agent serves the InvPredict production build on its loopback origin so monitoring requests and authentication stay same-origin.

## Install and configure

1. Run `npm ci` and `npm run build` in the InvPredict root. Repeat in `mcp-supabase`.
2. Use a Supabase project that has the Stage A core schema and follow-up purchasing migration. Those migrations are supplied in the InvPredict source export under `supabase/migrations/`. The Git baseline for this feature did not include that export's deployment or browser sign-in changes.
3. Copy [.env.example](.env.example) to an absolute path in a private directory. Set the project's HTTPS URL, publishable or legacy anon key, a Supabase Auth staff account, and `INVPREDICT_MCP_MODE=read-only`. Keep the file under the current OS user's control. Use a staff account with the lowest permissions that cover the intended tools. Staff who use a different sign-in method need a compatible password-authenticated staff account for this launch configuration.
4. Start the local agent from the repository root.

   ```powershell
   node --env-file="C:/private/invpredict-mcp.env" ./mcp-supabase/dist/monitor.mjs
   ```

5. Open [MCP Connection](http://127.0.0.1:4317/#/mcp-connection). Choose **Pair this browser** and enter the one-time token from `monitor-pairing.txt`. The default runtime directory is `%USERPROFILE%\.invpredict-mcp` on Windows and `~/.invpredict-mcp` on macOS or Linux. On Windows, use a runtime directory under the current user's private profile so files inherit that user's ACL. The agent prints the local address and pairing route. The token itself is stored in the pairing file, which the agent removes when the token is redeemed. Restart the agent to issue a new pairing token.

`INVPREDICT_MONITOR_PORT` overrides 4317. `INVPREDICT_MCP_RUNTIME_DIR` overrides the default runtime directory. Set the same runtime directory in both launches to share activity events. A hosted copy of InvPredict links to the local dashboard. Browser data is scoped to its origin.

## Claude Desktop

From Claude Desktop's developer settings, edit its MCP configuration. The default Windows location is `%APPDATA%\Claude\claude_desktop_config.json`. On macOS it is `~/Library/Application Support/Claude/claude_desktop_config.json`. Add the `invpredict-supabase` entry to the existing `mcpServers` object.

```json
{
  "mcpServers": {
    "invpredict-supabase": {
      "command": "C:/Program Files/nodejs/node.exe",
      "args": [
        "--env-file=C:/private/invpredict-mcp.env",
        "C:/path/to/InvPredict/mcp-supabase/dist/server.mjs"
      ]
    }
  }
}
```

Use the Node executable reported by `(Get-Command node).Source` on Windows or `command -v node` on macOS. Use absolute paths for the built program and environment file. The working directory is immaterial because the launcher uses absolute paths and resolves its dependencies from its own module. On macOS, replace the Windows paths with your absolute local paths. Quit Claude Desktop fully and reopen it. Check that its tool list includes `invpredict-supabase`.

The Local JSON MCP keeps its own launch entry and backup file configuration. Claude Desktop and the agent own different stdio sessions. The dashboard reports Claude Desktop as **Unknown**. Both instances publish sanitized activity to the same runtime journal when configured to use the same directory.

If Claude Desktop cannot launch the server, check the Node version, executable path, environment file, and build output. Protocol messages use stdout. For Supabase errors, check the staff credentials and deployment schema, then use **Run health check**. If browser pairing fails after a restart, use the latest pairing file.

## Data and authorization

Each tool signs in as the configured staff identity through Supabase Auth, uses the user's in-memory JWT for the data API, and rechecks the caller's own `staff` record and InvPredict's shared permissions. It projects only the fields it needs. A secret key, service-role key or write-mode setting causes the data connector to reject the configuration. Staff grants and RLS remain the database boundary. The dashboards display the monitoring account's permissions; another Claude Desktop account may have different permissions.

The tool list contains the 13 callable read-only tools below. Large evidence sets return an explicit error if they exceed the bounded scope. Reads from several relations are independent requests, so counts and comparisons can reflect concurrent database changes.

| Registered tool | Supabase mapping | Scope |
| --- | --- | --- |
| `business_snapshot` | `v_item_stock`, `warehouses`, `batches`, `purchase_orders`, `sales_orders` | Counts staff-visible operational records |
| `search_items` | `v_item_stock` | Item ID, name, SKU, or barcode |
| `get_item_details` | `v_item_stock`, `stock_levels`, `warehouses` | One item and a page of warehouse rows |
| `list_low_stock` | `v_item_stock.needs_reorder` | Reuses the migrated reorder threshold, including equality |
| `list_expiring_batches` | `batches` | Positive, unrecalled stock with a recorded expiry, using the InvPredict expiry rule |
| `list_overdue_invoices` | `v_invoices_computed` | Overdue sales invoices with positive balances |
| `recent_activity` | `audit_logs` | Event metadata only, with audit-management permission |
| `get_stock_discrepancies` | `items`, `stock_levels`, `batches` | One item. Insufficient batch coverage may represent unbatched stock |
| `get_replenishment_recommendations` | `v_item_stock`, `purchase_order_items`, `purchase_orders` | Existing reorder helper, using item lead time and open PO quantities |
| `trace_batch` | `batches`, `items`, `warehouses` | Direct current warehouse and item links. Purchase, sales, and movement lineage are unresolved in the available schema |
| `get_customer_insights` | `customers`, `sales_orders`, `invoices`, `payments` | One customer, using the existing purchase and payment risk rules |
| `get_supplier_performance` | `suppliers`, `purchase_orders`, `purchase_order_items` | One supplier. Delivery, quantity and completion metrics use recorded evidence. Pricing and the composite score are omitted |
| `get_three_way_match_exceptions` | `purchase_orders`, `purchase_order_items`, `invoices`, `suppliers`, `items` | One PO, using the existing matching rules. Receipts are cumulative line quantities. The schema cannot independently verify the bill's supplier identity |

| Unregistered tool | Classification | Blocker or existing RPC |
| --- | --- | --- |
| `get_stock_take_variances` | Read-only, unsupported | Physical count lines and approval receipts are browser snapshot data |
| `get_inventory_anomalies` | Read-only, unsupported | The Supabase schema lacks operational posting and review evidence required by the risk rules |
| `create_sale` | Write, disabled | `post_sale` |
| `adjust_stock` | Write, disabled | `adjust_stock` |
| `record_payment` | Write, disabled | `record_payment` |
| `create_draft_po` | Write, disabled | `create_draft_po` |
| `receive_purchase_order` | Write, disabled | `receive_po` |

The transactional RPCs in the supplied migrations perform role checks and write business audit rows. They do not require an approved request bound to a separate maker/checker or a replay-safe command ID. The existing Approval Workflow Engine uses IndexedDB to bind and replay approved workspace commands. Enabling an MCP write requires an equivalent server-side approval and idempotency transaction. No MCP write handlers or enabling switch are supplied.

## Monitoring and diagnostics

- `GET /__invpredict_mcp/status` returns process, protocol and database health, the live `tools/list` catalogue, verified read-only mode, last check times, uptime, and diagnostics. `?fresh=1` triggers a fresh check. The React page polls every seven seconds. Origin and Host validation, the request marker, and a rate limit protect the read-only endpoint.
- `GET /__invpredict_mcp/pair` opens the pairing form. Its same-origin `POST` validates and consumes the cryptographically random one-time token, then issues a separate HTTP-only, Secure, SameSite=Strict session cookie. The browser handles the cookie. React does not read it, and no monitor or Supabase credential is placed in browser storage by this feature.
- The agent checks the supervised process, sends SDK `ping` and `tools/list` requests, and reads `invpredict://mcp/diagnostics` over stdio. The resource verifies the current staff identity and performs a bounded read against `v_item_stock`. The aggregate response keeps service state, database state and Claude Desktop session state separate.
- The activity journal records timestamp, tool name, outcome, and sanitized error code for calls that reach a registered handler. SDK-rejected inputs and arbitrary external clients outside the shared runtime directory do not contribute tool events. The dashboard shows up to 40 entries from the preceding 24 hours. Connection failures are held separately in the monitoring agent's memory.
- The runtime folder and pairing token are local to the current OS account. The agent has no cross-origin API access or business-operation endpoint. The monitor remains available if its child exits and displays **Disconnected**. Restart the agent to start a new supervised MCP process.

## Validation

Run `npm test` in `mcp-supabase` for real modern and legacy SDK stdio, all registered read tools, authorization, credential rejection, and loopback monitoring tests. The tests use a local Supabase API fixture. They validate the chosen staff JWT on data requests and enforce read-only fixture methods. They do not attest the deployment's RLS configuration.

The exported migrations were also applied to an ephemeral PostgreSQL instance with simulated Supabase claim helpers. The check verified 16 RLS-enabled tables and two security-invoker views. Anonymous queries to selected seeded relations were denied, authenticated non-staff saw no rows, staff saw the rows, and direct audit inserts were denied. Deployment verification still requires the target Supabase project.

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run check:bundle` in the InvPredict root. Run `npm test` in `mcp` for the independent Local JSON MCP.

For staging RLS verification, use an approved test project with seeded, non-sensitive rows. Check the deployed policies on the tables listed above and confirm the two views use `security_invoker`. Compare a staff session, an authenticated non-staff session, and anonymous requests against those same rows. Confirm that financial and audit scopes denied by the test staff permissions also fail through the MCP. The health check does not compare identities or inspect policy definitions. No production postings are required.
