import { McpServer } from '@modelcontextprotocol/server';
import {
  createQueries,
  lowStockInput, lowStockOutput,
  overdueInput, overdueOutput,
  expiryInput, expiryOutput,
  valuationInput, valuationOutput,
  productInput, productOutput,
} from './queries.mjs';

const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};

/** @param {Record<string, unknown>} result */
function response(result) {
  return {
    structuredContent: result,
    content: [{ type: /** @type {const} */ ('text'), text: JSON.stringify(result) }],
  };
}

/** @param {ReturnType<typeof createQueries>} queries */
export function createServer(queries) {
  const server = new McpServer({ name: 'invpredict-local-inventory', version: '1.0.0' });

  server.registerTool('list_low_stock', {
    description: 'List products at or below the InvPredict dashboard reorder threshold from the exported backup.',
    inputSchema: lowStockInput, outputSchema: lowStockOutput, annotations,
  }, input => response(queries.lowStock(input)));

  server.registerTool('list_overdue_invoices', {
    description: 'List overdue sales invoices and outstanding balances from the exported backup.',
    inputSchema: overdueInput, outputSchema: overdueOutput, annotations,
  }, input => response(queries.overdue(input)));

  server.registerTool('list_expiring_batches', {
    description: 'List batches within the expiry window from the exported backup.',
    inputSchema: expiryInput, outputSchema: expiryOutput, annotations,
  }, input => response(queries.expiring(input)));

  server.registerTool('get_inventory_valuation', {
    description: 'Estimate INR inventory value from recorded purchase receipts and snapshot item stock. Reports valuation coverage.',
    inputSchema: valuationInput, outputSchema: valuationOutput, annotations,
  }, input => response(queries.valuation(input)));

  server.registerTool('get_product_stock', {
    description: 'Look up recorded product, warehouse and batch stock by item ID, SKU or barcode in the exported backup.',
    inputSchema: productInput, outputSchema: productOutput, annotations,
  }, input => response(queries.product(input)));

  return server;
}
