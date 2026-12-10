# InvPredict E-Way Bill Architecture & Statutory Operations Manual

## 1. Overview
The E-Way Bill (EWB) module simulates statutory compliance workflows for goods in transit under the Goods and Services Tax (GST) laws of India. It enables generating, viewing, updating conveyance vehicle details (Part-B), and cancelling simulated electronic way bills from:
1. **Sales Orders / Invoices**: Active sales invoices while an order is in `pending` status (prior to physical dispatch/marking `shipped`).
2. **Inter-Warehouse Stock Transfers**: Stock transfer dispatches between company hubs and regional branches.

InvPredict currently runs **in-browser using `MockEwayBillProvider` only**. No backend server, GST Suvidha Provider (GSP) integration, or Government NIC Portal connection is implemented in this repository.

---

## 2. Regulatory Citations & Statutory Rules

| Citation | Rule / Section | Implementation in InvPredict |
|---|---|---|
| **CGST Rule 138(1)** | Consignment Value Thresholds | Inter-state movements exceeding ₹50,000 mandatorily require an E-Way Bill. Below threshold, voluntary generation is permitted. |
| **State GST Notifications** | Intra-State Threshold Overrides | Configurable per state. Tamil Nadu (Notification 04/2018-State Tax) and Maharashtra intra-state thresholds are defaulted to ₹1,00,000. Other states default to ₹50,000. |
| **CGST Rule 138(9)** | Cancellation Window | An E-Way Bill can strictly only be cancelled within **24 hours** of generation, provided the conveyance has not been intercepted in transit. Attempted cancellation after 24 hours is rejected. |
| **CGST Rule 138(10)** | Validity Period by Distance | **Regular Cargo**: 1 day for every 200 km or part thereof.<br>**Over Dimensional Cargo (ODC)**: 1 day for every 20 km or part thereof. Expiry countdown is computed against the injectable central `Clock`. |
| **CGST Rule 55** | Delivery Challan for Non-Sale Transfers | Same-GSTIN internal stock transfers generate a Rule 55 Delivery Challan with ₹0 tax liability and no revenue/COGS recognition. |
| **CGST Act Section 25(4)** | Distinct Persons Tax Invoicing | Branch transfers between distinct GSTIN registrations constitute supply between distinct persons; system displays statutory warning that a Tax Invoice is required. |
| **Accountant Confirmation** | Mandatory Advisory | "Confirm rates and current rules with your accountant" note is displayed on tax/E-Way Bill settings and applicability indicators. |

---

## 3. Architecture & Provider Abstraction

### Interface: `EwayBillProvider` (`src/services/ewayBillProvider.ts`)
```typescript
export interface EwayBillProvider {
  generate(request: EwayBillGenerateRequest): Promise<EwayBill>;
  getByNumber(ewbNo: string): Promise<EwayBill | null>;
  updateVehicle(ewbNo: string, request: EwayBillUpdateVehicleRequest): Promise<EwayBill>;
  cancel(ewbNo: string, request: EwayBillCancelRequest): Promise<EwayBill>;
}
```

### Provider Implementations:
1. **`MockEwayBillProvider` (Active / Default — Only Working Implementation)**:
   - In-memory simulated provider with pre-seeded data.
   - Generates 12-digit simulated E-Way Bill numbers (e.g., `381000...`).
   - Idempotent: Subsequent generation requests for the same invoice/transfer return the existing active bill.
   - Prominently flags `isSandbox: true` and displays **"SANDBOX - NOT A REAL E-WAY BILL"** in UI badges, print preview modal watermarks, and audit logs.
   - Enforces 24-hour statutory cancellation rules against `Clock`.

2. **`GspProviderSkeleton` (Not Implemented — Design Only)**:
   - Client stub referencing `/api/ewb/generate`, `/api/ewb/update-vehicle`, and `/api/ewb/cancel`.
   - **Status: Not implemented (design only).** None of the `/api/ewb/*` server routes exist in this repository, and there is no backend server to host GSP credentials (`GSP_CLIENT_ID`, `GSP_CLIENT_SECRET`, `GSTIN_USERNAME`, `GSTIN_PASSWORD`). Setting `VITE_GST_PROVIDER` to anything other than `mock` will fail unless you build and deploy those server endpoints separately.

### Environment Variables
```bash
# Active default in this client-only SPA:
VITE_GST_PROVIDER=mock
```
- The planned `/api/ewb/*` endpoints (`api/ewb/*.ts`) are **not implemented (design only)**.

---

## 4. Secret Hygiene & Client-Side Access Controls
1. **No Browser Secrets**:
   - `scripts/check-bundle-secrets.mjs` (`npm run check:bundle`) runs in CI after `npm run build` and fails if any built file in `dist/` matches `GEMINI`, `AIza`, or `api_key`-style patterns.
   - No GSP credentials or API keys exist in the client bundle.
2. **Client-Side Role Demonstration (No Sign-In)**:
   - There is no user authentication or server-side authorization; role switching is a client-side demonstration.
   - In the browser UI/state: `admin`, `inventory_manager`, and `billing_clerk` can generate simulated E-Way Bills; cancellation is restricted to `admin`.
3. **In-Memory Audit Trails**:
   - Every operation (`Generate`, `Update Vehicle`, `Cancel`, `Generation Failure`) appends an in-memory audit log entry capturing operator name, role, timestamp, document reference, distance, and sandbox tag. Audit logs reset on page refresh.

---

## 5. UI & Operational Workflow

### Sales Orders & Invoicing:
1. In the **Sales Orders** page, orders reside in `pending` until physically dispatched.
2. While `pending`, viewing the order's generated invoice opens the **E-Way Bill Panel**:
   - Displays statutory readiness checks (15-character GSTIN format **and official mod-36 check character**, HSN code length, valid PIN codes, warehouse & customer addresses, transport mode, vehicle plate format).
   - Shows applicability determination (e.g., *Mandatory: Inter-state consignment > ₹50,000*) and live validity countdown (`ewayBillCountdown` refreshed by `useNow()`).
   - Generates a simulated EWB or Delivery Challan.
   - Prints via a dedicated hidden iframe (`src/utils/printElement.ts`) with an **Open printable page** fallback while preserving the **"SANDBOX - NOT A REAL E-WAY BILL"** watermark on paper (`docs/print-checklist.md`).
3. When clicking **"Mark Shipped"**, if an E-Way Bill is **Required** and missing, a non-blocking confirmation warning alerts the operator before proceeding.

### Branch Sync & Stock Transfers:
1. In the **Branch Sync & Transfer** page, transfer creation collects transportation details:
   - Transporter Name & Transporter ID (optional)
   - Transport Mode (Default: Road)
   - Vehicle Registration Number (with live non-blocking validation warning for non-standard formats)
   - Approximate Distance in km (mandated under Rule 138)
2. Transfer rows display:
   - E-Way Bill status badge with expiry countdown (e.g., `Active (expires in 48h)` or `EXPIRED in transit`).
   - Delivery Challan view button showing Rule 55 format for same-GSTIN transfers.
   - Filter dropdown includes **"EWB Missing & Required"** to identify unpermitted dispatches.

---

## 6. Testing & Quality Assurance
Run the test suite:
```bash
npm test
```
The test suites (`src/rules/__tests__/ewayBillRules.test.ts` and `tests/ewayBill.test.ts`) verify:
- Applicability matrix (inter-state, intra-state Tamil Nadu/Maharashtra overrides, exempt items).
- Delivery Challan Rule 55 generation with ₹0 tax liability.
- Vehicle number format checks (warning without blocking).
- Rule 138(10) distance validity calculation (regular vs ODC).
- Rule 138(9) 24h statutory cancellation cutoff.
- Client-side RBAC rule checks (Admin-only cancellation).
- Idempotent mock generation.
- Absence of secret patterns in the mock provider.
