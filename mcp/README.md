# InvPredict local inventory MCP

Read five inventory reports from one InvPredict JSON backup over local MCP stdio. Open **Data & Backup** as an authorized admin in InvPredict and choose **Download backup**. The server reads the exported file once at startup. Restart the local server after exporting a newer file.

## Setup

Use a supported Node.js LTS release. The package and its locked official MCP TypeScript server SDK 2.4.0 support Node.js 20 or later. From the InvPredict repository root:

```text
npm --prefix mcp ci
npm --prefix mcp run typecheck
npm --prefix mcp run build
npm --prefix mcp test
```

Use the generated `mcp/dist/invpredict-mcp.mjs` entry as a child process in an MCP client. Set the executable to `node` and pass explicit absolute paths as separate arguments. For example, a host that uses `mcpServers` configuration can use:

```json
{
  "mcpServers": {
    "invpredict": {
      "command": "node",
      "args": [
        "C:/path/to/InvPredict/mcp/dist/invpredict-mcp.mjs",
        "--backup",
        "C:/path/to/private/invpredict-backup.json",
        "--stale-after-hours",
        "24"
      ]
    }
  }
}
```

Save that configuration in the host’s local settings. For hosts that require an absolute executable path, substitute the full path to `node.exe`. `--stale-after-hours` is optional and accepts integer values from 1 through 8760. The command waits for MCP messages on stdin. Use `--help` to see arguments on stderr. [Official SDK stdio guide](https://ts.sdk.modelcontextprotocol.io/v2/serving/stdio)

## Tools

| Tool | Example arguments | Behavior |
|---|---|---|
| `list_low_stock` | `{"limit": 10}` | Lists products at or below the InvPredict dashboard reorder threshold using the backup’s adaptive settings. Compare the recorded item and warehouse quantities in each result. |
| `list_overdue_invoices` | `{"customerId": "customer-id"}` | Uses the app’s invoice balance and overdue rules, including linked payments. Returns document ID, due date, balance, and customer ID and name when linked. |
| `list_expiring_batches` | `{"days": 14, "warehouseId": "warehouse-id"}` | Shows batches expiring within the window, expired batches, and batches with unknown dates. The window defaults to the valid backup setting, then 30 days. Zero-quantity batches are excluded. Use `includeExpired: false` to omit earlier dates or `includeRecalled: true` to include recalled batches. Expires-today uses the app’s `Expired` classification. |
| `get_inventory_valuation` | `{"offset": 0, "limit": 20}` | Estimates recorded on-hand value in INR using weighted average rates from valid, explicitly received purchase quantities. Reports a subtotal for priced products across all pages, counts of priced and unpriced products, and nulls when recorded receipts cannot provide a cost or stock is negative. |
| `get_product_stock` | `{"barcode": "0123456789012"}` | Looks up exactly one of `itemId`, `sku` (case insensitive), or `barcode` (exact, leading zeros preserved). Distinguishes reported item, warehouse, and batch totals. Batch detail includes recorded quantities, status and recall flags. Totals include all valid records and the detail is capped at 100 warehouse rows and 100 batch rows per returned product. |

Each tool accepts `limit` from 1 through 50 and a nonnegative `offset`. Use the result’s `nextOffset` to page through matches. Results have a `source` object containing the backup declaration of creation time, schema version, revision, business timezone, evaluation time, age, freshness, and freshness warnings. Queries use the current time and the backup’s configured business timezone, with Asia/Kolkata as the fallback. An invalid or future export timestamp yields unknown freshness. The file’s modification time does not determine snapshot age.

## Backup handling and limits

- A complete v1 export must pass InvPredict’s existing envelope and integrity checks. The file reader accepts a local absolute path to a regular file and caps input at 25 MiB. The server rejects invalid UTF-8, deeply nested input, malformed JSON, unsupported newer versions, and structural errors. These failures stop startup and print a short message to stderr.
- Report-specific validation skips malformed rows that pass the app’s envelope validator. Query results include omission warnings or nulls where facts cannot be derived safely. Batches with missing or invalid expiry are marked `Unknown`. Warehouse and batch data describe the exported records. A batch total can differ from on-hand because some items are unbatched.
- Valuation does not infer purchased quantities from ordered quantities or use the app’s demo cost rates. The estimate is not a lot-level FIFO valuation, a live balance, or a replacement for an accounting ledger.
- The local client inherits access to the report data its operator selected. Use a trusted MCP host and keep backups out of Git. The server registers only the five query tools. It has no HTTP listener, browser storage connection, export tool, or path argument on tool calls. It opens the one configured backup read-only and never writes application records. The host may transmit tool results to its model provider under the host’s data settings.

## Tests

`npm --prefix mcp test` builds the entry and launches it as a child process using the official SDK client. Tests exercise all tool calls, lookup and pagination, incomplete rows, stale and invalid metadata, malformed backups, path and mutation-tool rejection, and unchanged backup bytes. Fixture files are temporary and created under the ignored package build directory.
