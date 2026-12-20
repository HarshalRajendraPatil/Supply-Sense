Think of this as your **complete owner’s manual** for SupplySense—written assuming zero prior knowledge of supply chains, accounting, warehousing, or AI. No code, no cryptic acronyms left unexplained, and every example pulled straight from the live demo company we just loaded into your database.

---

# Part 1: The 30-Second Big Picture

Imagine you own a company called **Meridian Industrial Supply** (that’s the demo company currently in your database). You don’t *manufacture* anything yourself—you **buy** industrial parts (sensors, cables, bearings, valves, boxes, safety gloves) from outside companies, **store** them in your 3 warehouses (Mumbai, Bengaluru, Delhi), and **sell/supply** them to customers.

Every single day, you face five stressful questions:
1. **What do we currently have, and where is it?** (Am I about to run out of something in Bengaluru even though I have plenty in Mumbai?)
2. **What will customers buy next?** (If winter or festival season is coming, do I need 2x as many boxes?)
3. **Which suppliers can I actually trust?** (Company B charges ₹225 instead of ₹240—great!—except they deliver 5 days late almost every single time, costing me angry customers.)
4. **Is a supplier quietly overcharging me?** (Wait… didn’t we buy this same sensor for ₹240 last month? Why is this invoice charging ₹310?)
5. **What should I buy right now, how many, and from whom?**

Most small and medium businesses answer these questions with messy Excel sheets, WhatsApp messages, stacks of PDF invoices, and gut instinct.

**SupplySense replaces that chaos with one unified system.** It tracks what you own, records every purchase and delivery, turns messy documents into clean records, spots risks, and eventually uses AI to predict demand, catch weird prices, and recommend the exact best purchase—while always keeping a **human in charge** of clicking "Approve."

---

# Part 2: Complete Glossary (Plain English + Real Examples)

Here is every single business and technical term used in SupplySense, translated into everyday language.

## A. Products & Catalog Terms

- **SKU (Stock Keeping Unit):** A unique ID code that *your* company invents to identify one exact product. Think of it like a barcode or roll number.
  - *Example:* `SEN-IND-500` means *Industrial Proximity Sensor X500*. Two different products in your company can **never** share the same SKU.
- **Canonical Product (Master Record):** The single "official" version of a product in your catalog.
  - *Why it matters:* Supplier A writes *"Industrial Sensor X"*, Supplier B writes *"Sensor X Industrial Pack"*, and Supplier C writes *"PX-500 Sensor"*. To a dumb spreadsheet, those look like 3 different items. In SupplySense, you link all three to **one canonical product** (`SEN-IND-500`) so your stock counts and price comparisons aren’t split into pieces.
- **Base Unit / Unit of Measurement (UOM):** The single standard way you count a product—like `unit`, `pcs` (pieces), `box`, `pack`, `roll`, `kg`, `litre`.
- **Pack Quantity:** How many base units are inside one thing a supplier sells.
  - *Example:* If Supplier A sells a **pack of 10 sensors** for ₹2,400 and Supplier B sells **1 sensor** for ₹260, comparing ₹2,400 vs ₹260 is misleading! Dividing by pack quantity shows Supplier A is actually **₹240 per sensor** (cheaper!). That conversion is called **Price Normalization**.
- **Category / Brand / Model Number:** Extra labels (`Sensors`, `VoltEdge`, `PX-500`) that help filter, search, and prove whether two similarly named products are truly identical or actually different models.
- **Archive (Soft Delete):** Hiding a product or warehouse from active daily use *without erasing it from history*. Why? Because old invoices and deliveries still point to that product—if you permanently deleted it, your past financial records would break!
- **Product Merging:** If someone accidentally created two separate SKUs for the exact same real-world item, merging moves all supplier offers and stock balances into the "winner" SKU, archives the duplicate, and records the action in the audit log.

## B. Warehouse & Inventory Terms

- **Warehouse (Depot):** A physical building where you store goods. Your demo org has 3: **Mumbai Central Depot (`MUM-01`)**, **Bengaluru Tech Hub (`BLR-01`)**, and **Delhi North Logistics (`DEL-01`)**.
- **Inventory (Stock):** The actual physical goods sitting on your warehouse shelves.
- **On-Hand Quantity:** What you could walk into the warehouse and physically touch right now.
  - *Example:* There are 62 units of `SEN-IND-500` sitting on shelves in Mumbai.
- **Reserved Quantity:** Stock that is physically still on the shelf, **but already promised to a customer order**—so you must *not* count it as free to sell to someone else.
  - *Example:* Of those 62 sensors, 18 are promised to Customer ABC.
- **Available-to-Promise (ATP):** Physical stock minus reserved stock. In the example above: `62 - 18 = 44` units you can safely promise to a *new* customer today.
- **Confirmed Incoming Stock:** Stock you have already ordered from a supplier (and they confirmed the order!), which is currently on its way to your warehouse—it hasn't arrived yet.
  - *Example:* Your demo org has an open confirmed Purchase Order (`PO-2026-OPEN-01`) bringing **40 more sensors** to Mumbai.
- **Inventory Position:** The *true planning number* used to decide whether to reorder:
  > **Inventory Position = On-Hand + Confirmed Incoming − Reserved**
  - *Using `SEN-IND-500` in Mumbai:* `62 + 40 − 18 = 84` units. Notice why this formula is genius: if you ignored "Incoming", you’d panic and accidentally order twice! If you ignored "Reserved", you’d think you had plenty when it was already promised to someone else!
- **Lead Time:** How many days it takes between *placing* an order with a supplier and the truck actually *arriving* at your warehouse door.
  - *Example:* Bharat Electronics has a 5-day lead time; Velocity Motion Systems quotes 12 days.
- **Safety Stock:** Extra "cushion / emergency" inventory you keep on hand *just in case* customers suddenly buy faster than usual OR a supplier's truck gets delayed. Think of it like carrying a spare tire.
- **Reorder Point (ROP):** The "alarm bell" stock level. When your **Inventory Position** drops to or below this number, it’s time to place a new order—so the truck arrives *before* you hit zero!
  > **Reorder Point = (Expected Daily Sales × Lead Time Days) + Safety Stock**
  - *Simple example:* You sell 10 sensors/day, delivery takes 5 days (`10 × 5 = 50` sold while waiting), and you want a 20-sensor cushion. Your Reorder Point is **`70`**. Order when you reach 70, and right as you dip near 20, the new truck pulls up!
- **Stock Health Statuses:**
  - **Out of Stock:** On-hand is `0` (empty shelf—you're losing sales right now! In your demo, `PLC-IO-16CH` in Bengaluru is out of stock).
  - **Critical:** Inventory position is at or below **Safety Stock** (you're eating into your emergency cushion).
  - **Low:** Inventory position is at or below **Reorder Point** (time to reorder).
  - **Approaching Reorder:** Within 20% above the Reorder Point (heads-up, order soon).
  - **Healthy:** Comfortably stocked—no action needed.
  - **Overstock:** Above your configured Maximum Stock Level (too much cash tied up sitting on shelves collecting dust, like `CBL-SHD-4C` in Delhi).
- **Stock Movement Ledger:** A permanent, unchangeable diary (called **append-only**) of every single time stock goes up or down—like a bank statement. Instead of just rubbing out "62" on a whiteboard and writing "102", SupplySense records: *"Received +40 units against PO-2026-OPEN-01 on Dec 20 → Balance went from 62 to 102."*
  - Movement types: `receipt` (goods arrived), `issue` (goods shipped out/used), `adjustment_in` / `adjustment_out` (fixing a count after a physical shelf check), `reserve` (hold for an order), `release` (cancel a hold), `transfer_in` / `transfer_out` (moving between warehouses).
- **Stockout:** A period when a shelf was completely empty (0 units).
  - *Crucial distinction for Sales History:* If you sold **0** sensors on Tuesday because you had **0 on the shelf**, that does **NOT** mean customers didn’t want sensors! Customers *may* have wanted 15 of them. That’s why SupplySense tags each sales row with `available`, `stockout`, or `unknown`—so future AI doesn’t get tricked into thinking "nobody buys this product."

## C. Procurement & Purchasing Terms

- **Procurement:** The complete business process of finding suppliers, comparing prices and reliability, buying goods, receiving deliveries, checking invoices, and approving purchases. Simply put: **"Smart business buying."**
- **Supplier (Vendor):** The outside company you buy products *from*.
- **Payment Terms (`Net 30`, `Net 45`, `Net 15`):** How many days after receiving an invoice you have to pay the supplier. `Net 30` means "pay within 30 days."
- **Tax ID (`GSTIN` / `TRN`):** A supplier’s official government tax registration number (GSTIN in India, TRN in UAE). Helps identify a supplier uniquely and check invoices properly.
- **MOQ (Minimum Order Quantity):** The smallest number of units a supplier is willing to sell you in one order.
  - *Example:* Even if you only need 18 sensors, if the supplier’s MOQ is `25`, you have to order at least `25`.
- **Quotation (Quote):** A price offer a supplier sends you *before* you commit to buying.
- **Purchase Order (PO):** The **official written contract** *you* send to a supplier saying: *"Please send us 40 units of `SEN-IND-500` at ₹240 each, delivered to Mumbai by Dec 24."*
  - **PO Lifecycle (Statuses):**
    - `draft` → You’re preparing it internally; not sent yet.
    - `sent` → Emailed/sent to supplier.
    - `confirmed` → Supplier said "Yes, deal!" *(Now it counts as **Confirmed Incoming Stock**!)*
    - `partially_received` → Part of the order arrived (e.g., 25 of 40 boxes).
    - `received` → Everything arrived.
    - `cancelled` → Called off (does *not* count as incoming stock or expenditure).
- **Delivery Receipt:** The record of what *actually* showed up on the loading dock, and *when*.
- **Promised vs. Actual Delivery Date:** Comparing what the supplier *promised* against the day the truck *actually arrived*.
- **Grace Period:** Forgiveness days before counting a delivery as "late." Your demo org uses **1 grace day**: if promised for the 10th and it arrives on the 11th, it’s still `on_time`; if it arrives on the 12th, it’s `late` (delay: 2 days).
- **On-Time Rate / Late-Delivery Rate:** Percentage of deliveries that arrived on time vs. late.
  - *Example:* If a supplier delivered 5 times and 4 were late, their late-delivery rate is **80%** (high risk!).
- **Fulfillment Rate:** Out of all non-cancelled orders placed with a supplier, how many were actually delivered.
- **Invoice:** The **bill** the supplier sends *you* demanding payment after (or with) the delivery.
  - *PO vs. Invoice:* **PO** = *"Here is what we ask to buy."* **Delivery** = *"Here is what physically arrived."* **Invoice** = *"Here is what you owe us."* (In professional procurement, businesses check all three match—so they never pay for goods that didn't arrive or at a higher price than agreed!)
- **Recommendation (Reorder Draft):** A suggestion produced by SupplySense saying: *"Hey, you’re low on `SEN-IND-500` in Mumbai. I recommend ordering 100 units from Bharat Electronics for ₹24,000."* It stays a **draft** until a human approves, modifies, defers, or rejects it.
- **Human-in-the-Loop:** The ironclad product rule that **software never spends company money automatically**. SupplySense recommends; a human decides.
- **Defer / Reject / Modify:**
  - *Approve:* Green-light it (and optionally auto-create a Draft PO).
  - *Modify:* Change the quantity or switch the supplier before approving.
  - *Defer:* "Not right now, let me revisit later."
  - *Reject:* "No, don’t buy this" (with a comment explaining why).
- **Currency Minor Units (Paise / Cents / Fils):** Instead of storing ₹240.50 as a decimal `240.50`, SupplySense stores **`24050` paise** (whole integer). Why? Because normal computer decimal math has subtle rounding glitches (try adding `0.1 + 0.2` in JavaScript and you get `0.30000000000000004`!). Storing whole paise means **zero rounding errors ever**.

## D. Security, Data & Architecture Terms

- **Multi-Tenant / Organization Isolation:** One SupplySense deployment can host *hundreds* of completely separate companies ("tenants"). Company A must **never** be able to see, guess, or touch Company B’s products, prices, suppliers, or documents—even if someone tampers with a URL or ID.
- **RBAC (Role-Based Access Control):** Not every employee should be able to do everything. SupplySense checks the user's **role** (Admin, Procurement Manager, Inventory Manager, Viewer) on every single action.
- **Access Token & Refresh Token:**
  - *Access Token:* A short-lived (15-minute) digital wristband that proves who you are on each click. Kept only in browser memory so stolen scripts can’t grab it from disk.
  - *Refresh Token:* A longer-lived (7-day) locked ticket stored in a secure browser cookie (`HttpOnly`, invisible to page scripts). Every time it’s used to get a new wristband, it gets **replaced ("rotated")**. If someone steals an *old* ticket and tries to replay it, SupplySense notices immediately and **logs out the entire session family** to protect you!
- **Audit Log:** A permanent security camera log of every important change—who did it, what they changed, when, and what entity was affected.
- **Idempotency ("Safe to Retry"):** If your Wi-Fi hiccups and you click "Add 50 sensors" twice (or a background worker retries a task), an **idempotency key** tells SupplySense: *"Wait, I already processed this exact request—return the existing result instead of adding 50 sensors a second time!"*
- **Database Transaction ("All-or-Nothing"):** Suppose recording a delivery has to do 4 things: (1) save the delivery record, (2) update the PO status, (3) add 40 sensors to warehouse stock, and (4) update supplier reliability stats. If step 3 fails halfway through, a **transaction** rolls back steps 1 and 2 automatically—so your data can *never* get stuck half-updated and corrupted!
- **SHA-256 File Hash (Digital Fingerprint):** A unique 64-character fingerprint calculated from a file’s *exact contents*—not its filename! If someone uploads `invoice_april.pdf` and later uploads the exact same file renamed to `scan_final_2.pdf`, the fingerprints match identically, and SupplySense immediately flags it as a **Duplicate Document**.
- **Magic Bytes (File Signature Check):** Anyone can rename a virus `evil.exe` to `invoice.pdf`. SupplySense inspects the actual first few hidden bytes inside the uploaded file to verify a PDF is *truly* a PDF, a PNG is truly a PNG, etc.
- **Signed Upload URL:** Instead of leaving a storage folder open to the public, SupplySense gives the browser a temporary, tamper-proof upload ticket (valid for 10 minutes) for one exact file.
- **Synthetic Demo Data:** Realistic *made-up* data (fake company, fake suppliers, fake orders) clearly marked with a yellow **"Synthetic Demo Data"** badge so nobody mistakes practice numbers for real financial results.

## E. Future AI, ML & Background-Processing Terms

- **Background Job / Queue (BullMQ + Redis):** Imagine uploading a 20-page scanned invoice. OCR + AI might take 15 seconds. You don’t want your browser frozen waiting! So instead:
  - The API immediately hands you a receipt ("Job created!"), puts a sticky note on a fast to-do board (**Redis**), and a separate helper program (**BullMQ worker**) picks up the note and does the heavy lifting behind the scenes while you keep working.
  - **Redis** = ultra-fast in-memory whiteboard (great for job queues and temporary **caching**—remembering expensive dashboard numbers for a minute so pages load instantaneously).
  - **MongoDB** = permanent filing cabinet (the true source of truth—even if Redis restarts, nothing important is lost).
- **Transactional Outbox:** A super reliable safety trick: when saving a document, we save a "hey worker, please process this!" reminder inside the *same* all-or-nothing database transaction. Even if Redis briefly goes offline, the reminder is never lost and gets sent once Redis is back.
- **OCR (Optical Character Recognition):** Turning a *picture* of text (like a scanned paper invoice or photo) into *real computer-readable text*.
- **NLP (Natural Language Processing) / Entity Extraction:** Reading that raw messy text and pulling out structured facts: *"Invoice # = `INV-1045`, Date = `15 Nov 2026`, Tax = `18%`, Total = `₹1,41,600`."*
- **Embeddings & Vector Search:** Turning product descriptions into lists of numbers ("coordinates in meaning-space") so that `"Industrial Sensor X"` and `"Sensor X Industrial Pack"` land right next to each other even when the exact words differ. **MongoDB Vector Search** finds the nearest neighbors quickly.
- **Demand Forecasting (and P10 / P50 / P90 Quantiles):** Predicting how many units customers will buy in the next 7, 14, 30, or 90 days. Instead of giving one rigid guess (which is almost always slightly wrong), SupplySense's future AI predicts a **range**:
  - **P10 (Optimistic-low / 10th percentile):** Only a 10% chance demand is *lower* than this.
  - **P50 (Most likely / median):** Best middle estimate.
  - **P90 (High-demand / 90th percentile):** Only a 10% chance demand is *higher* than this.
  - *Why this matters:* A wide gap between P10 and P90 means *unpredictable demand* → so you automatically keep **more Safety Stock**!
- **XGBoost / Baselines / Backtesting:**
  - **Baseline:** A super simple rule (like *"assume next week sells the same as the average of the last 4 weeks"*) that any fancy AI *must beat* to earn its keep.
  - **XGBoost:** A battle-tested machine-learning algorithm amazing at spreadsheets/tables (demand forecasting and late-delivery prediction).
  - **Time-Based Backtesting:** Testing a prediction model by pretending it’s 6 months ago, letting it predict the future using *only* past data, and grading it against what actually happened. (Never letting it "peek" at the future!)
- **Price Anomaly Detection (`IsolationForest`):** Finding weird, outlier prices—like a supplier suddenly billing ₹380 when the same SKU normally costs ₹230–₹250. *Important rule:* An anomaly is a **question mark**, not an accusation! Maybe the global copper price spiked. A human labels it *Legitimate* or *Requires Investigation*.
- **Procurement Optimization (`Google OR-Tools`):** A mathematical puzzle solver. Given 250 products, 20 suppliers, budgets, warehouse space limits, MOQs, prices, and late-delivery risks, it finds the mathematically cheapest & safest combination of orders that obeys *every single rule*.
- **Policy Simulation:** A "video game replay" of your historical sales day-by-day to compare *"What would have happened if we used SupplySense's rules vs. a simple fixed reorder point?"* — measuring stockouts, total cost, and fill rate (always clearly labeled *Simulated*, never claimed as guaranteed real-world savings!).
- **LLM & RAG (AI Procurement Assistant):**
  - **LLM (Large Language Model):** A conversational AI (like ChatGPT/Gemini) that writes clear English explanations.
  - **RAG (Retrieval-Augmented Generation):** Forcing the LLM to look up *your company’s real database numbers and documents first* before answering—and banning it from inventing prices, stock counts, or supplier risk scores!

---

# Part 3: Meet Your 4 Users (Roles & Permissions)

In your seeded demo org, every employee role has a tailored set of permissions:

| Role | Demo Login (`Demo@1234`) | Real-World Job | What They Can Do |
|---|---|---|---|
| **Admin** (`Aarav Mehta`) | `admin@supplysense.demo` | Business Owner / IT Lead | **Everything**: org settings, add/manage members & roles, view audit logs, approve purchases, manage stock & suppliers. |
| **Procurement Manager** (`Priya Nair`) | `procurement@supplysense.demo` | Buyer / Vendor Manager | Manage suppliers & pricing, create POs, approve invoices & uploaded documents, generate & **approve/reject/defer** purchase recommendations, review anomalies. Cannot manage users or edit org settings. |
| **Inventory Manager** (`Rohan Kulkarni`) | `inventory@supplysense.demo` | Warehouse Lead | Manage warehouses, products, stock movements, CSV/XLSX imports, sales history, product matching, and generate reorder drafts. **Cannot approve purchases/invoices** (separation of duties—so the warehouse can't both edit counts and spend money unapproved!). |
| **Viewer** (`Ananya Rao`) | `viewer@supplysense.demo` | Auditor / Executive / Analyst | **Read-only access** across dashboards, inventory, suppliers, POs, documents, and jobs. Cannot create, edit, or approve anything. |

---

# Part 4: Screen-by-Screen Tour of What We Built

Here is every single screen in the left sidebar of your app, what it shows, and why it exists:

### 1. Overview (Dashboard)
Your executive morning briefing.
- **6 KPI Summary Cards:** Total Products (`12`), Total Suppliers (`5`), Total Inventory Value (`₹13,75,270.00`), Low/Critical Stock (`6`), Pending Recommendations (`7`), Active Price Anomalies (`0` — unlocks with Python AI).
- **4 Theme-Aware Charts:**
  - *Historical Demand (Weekly Units)* — shows actual past sales; forecast curve plugs in when Python XGBoost goes live.
  - *Inventory Distribution by Category* — where your physical units sit (`Sensors`, `Mechanical`, `Packaging`, etc.).
  - *Supplier Delivery Performance* — green On-Time vs red Late stacked bars per supplier (you can immediately spot `SUP-VMS` Velocity Motion Systems as the bad apple!).
  - *Historical Purchasing Expenditure* — monthly total spend across non-cancelled POs.
- **Operational Alerts:** Low/out-of-stock SKUs + high-delivery-risk suppliers with direct clickable links.
- **Recent Activity:** Live feed from the audit log showing who did what.

### 2. Inventory
The heartbeat of your warehouses, organized into **4 tabs**:
- **Stock Balances:** Shows every SKU × Warehouse combination with On-Hand, Reserved, Incoming, **Inventory Position**, Reorder Point, Estimated Value, and icon+text Status Badge (never color alone!).
- **Alerts:** Filtered list of everything needing attention (`Out of Stock`, `Critical`, `Low`, `Approaching Reorder`, `Overstock`).
- **Movement Ledger:** The unchangeable bank-statement diary of every receipt, issue, reserve, release, and adjustment.
- **Sales History:** Past demand observations tagged with `available` / `stockout` / `unknown` so future AI won’t confuse empty shelves with zero demand.
- **Actions:** *Record Movement* (atomic transaction), *Import CSV/XLSX* (bulk upload with exact row-by-row error feedback!), and *Generate Reorder Drafts*.

### 3. Products
Your clean master catalog with **2 tabs**:
- **Canonical SKUs:** Every official product with SKU, category, brand/model, base unit, default Reorder Point/Safety Stock, standard cost, and Archive action.
- **Match Candidates:** Right now, you can type a messy supplier description (like `"Sensor X500 Industrial Pack"`) and our **deterministic token + attribute matcher** proposes candidate canonical SKUs, checks for model/unit conflicts, and lets you **Confirm** or **Reject**. Those decisions are saved as labeled training feedback for when the AI embedding model arrives!

### 4. Suppliers
Your vendor scorecard:
- Shows each supplier’s quoted lead time, number of deliveries, late-delivery %, payment terms, and **Delivery Risk badge**.
- Notice **`Zenith New Ventures (Unrated)`** shows **`Insufficient Data`** instead of pretending they’re "Low Risk" with 0 deliveries—that’s deliberate honest engineering!
- Click any supplier name to see full metrics, average delay days, and products supplied.
- **Compare Suppliers** button: pick any SKU and see all suppliers offering it side-by-side by **normalized unit price**, MOQ, lead time, and delivery risk.

### 5. Procurement
Your buying command center with **4 tabs**:
- **Recommendations:** Draft reorder suggestions generated right now by deterministic **rule-based logic** (clearly labeled `Rule-Based` so you never confuse it with future OR-Tools ML). Click **Review** to inspect the exact math & rationale, add comments, **Approve** (optionally auto-creating a Draft PO!), **Modify**, **Defer**, or **Reject**.
- **Purchase Orders:** Create Draft POs, confirm them (immediately boosting *Incoming Stock* in Inventory!), and track lifecycle status.
- **Invoices:** View bills, check duplicate protection (`org + supplier + normalized invoice #`), and approve/reject pending bills.
- **Deliveries:** Record incoming shipments against confirmed/partial POs. Checking *"Post receipt movement into inventory atomically"* updates the PO, adds stock to the shelf, calculates on-time vs. late (with grace days!), recomputes supplier reliability metrics, and fires an alert if late—**all in one all-or-nothing transaction!**

### 6. Documents
Your secure commercial document vault:
- **Upload Document:** Runs a 3-step secure flow: (1) create metadata + issue 10-minute signed upload ticket → (2) upload binary with magic-byte validation → (3) verify SHA-256 fingerprint & check for duplicates!
- **Sample ready to try:** `sample_bharat_invoice_nov2026.csv` (`Awaiting Review`).
- **Review:** Enter or verify extracted invoice fields (supplier, invoice #, date, currency, product, quantity, price, tax %) and click **Approve & Create Invoice** to atomically convert it into a verified Invoice.
- **Download:** Authorized streaming download (files are never exposed on public URLs).

### 7. Notifications
Operational inbox with severity badges (`critical`, `warning`, `info`), deduplication (so you don't get spammed 50 times about the same low-stock item!), deep links straight to the affected SKU or supplier, and mark-read / mark-all-read.

### 8. Jobs
Shows background processing jobs stored permanently in MongoDB (safe messages only—no internal server errors or Redis secrets ever leak to users). Today it tracks uploaded document review jobs and queued AI requests; tomorrow it tracks live BullMQ workers and retry counts!

### 9. Settings
Organized into **6 tabs**:
- **Appearance:** 3-state color theme selector (`System (currently light/dark)`, `Light`, `Dark`)—plus a quick 2-state sun/moon toggle in the top header.
- **Organization:** Company name, default currency, timezone, and late-delivery grace period.
- **Warehouses:** View & add physical storage facilities.
- **Members & Roles:** View team and add new users with specific RBAC roles.
- **Audit Logs:** Permanent compliance timeline of every important action.
- **Account:** Your profile & password change (which safely invalidates existing refresh tokens).

### 10. Honest "Pending AI Phase" Screens
- **Forecasting**, **Price Intelligence**, **Simulations**, and **AI Assistant**.
- *Why are they empty instead of showing fake charts?* Because a trustworthy procurement system **never lies about numbers**. Each screen already has its real MongoDB tables and API endpoints ready:
  - Clicking *Queue Forecast Run*, *Queue Anomaly Scan*, or *Queue Backtest Run* saves a real `queued` job visible on the **Jobs** page.
  - Asking the AI Assistant returns an honest *"Service not configured yet"* message rather than hallucinating stock levels.

---

# Part 5: One Real-World Story End-to-End

Let’s trace **`SEN-IND-500` (Industrial Proximity Sensor X500)** through your *actual seeded data* to see how everything locks together:

```text
1. Mumbai shelf has 62 sensors on hand, 18 reserved for customers,
   and 40 confirmed incoming on PO-2026-OPEN-01.
      ↓
2. Inventory Position = 62 + 40 − 18 = 84 sensors.
   Since the Reorder Point is 120, status automatically turns "LOW"
   and a deduplicated alert is created.
      ↓
3. Someone clicks "Generate Recommendations". SupplySense looks at:
   - Inventory position (84) vs Reorder Point (120)
   - Recent 60-day non-stockout sales velocity
   - Supplier offers (Bharat Electronics: preferred, ₹240, MOQ 25, 5d lead time;
     Apex Industrial: ₹230.40, MOQ 50, 12d lead time, moderate late rate)
      ↓
4. SupplySense creates a Draft Recommendation explaining its exact math.
   No money is spent yet!
      ↓
5. Priya (Procurement Manager) opens Recommendations → Reviews rationale →
   Clicks "Approve" with "Create Draft PO" checked.
   Audit log + approval history are recorded permanently.
      ↓
6. Priya confirms the PO. Immediately, those new sensors appear under
   "Incoming Stock" on the Inventory page—preventing double-ordering!
      ↓
7. Next week, the truck arrives. Rohan (Inventory Manager) records the Delivery
   (actual date vs promised date + 1 day grace period).
   In ONE all-or-nothing transaction:
   - PO status updates to "received"
   - Mumbai on-hand stock rises automatically + ledger entry appended
   - Low-stock notification auto-resolves if healthy again
   - Bharat Electronics' on-time delivery stats refresh immediately!
      ↓
8. Later, Bharat Electronics emails an invoice PDF. Priya uploads it to
   Documents (SHA-256 ensures no duplicate file), reviews/confirms the fields,
   and clicks "Approve & Create Invoice" — creating a duplicate-protected bill!
```

---

# Part 6: Built-In Safety Nets (Why This Feels "Production-Grade")

Even before adding AI, we built the hard engineering safeguards that separate a toy demo from a real business SaaS:
1. **No Cross-Company Data Leaks:** Your company ID always comes from your verified login membership in MongoDB—never from anything typed in the browser.
2. **No Floating-Point Money Bugs:** Every price and total is calculated in integer paise/cents (`₹13,75,270.00` = `137527000` paise).
3. **No Double-Counting:** Clicking buttons twice or re-importing the same spreadsheet row won't duplicate stock thanks to idempotency keys and unique database indexes.
4. **No Half-Broken Updates:** Stock + ledger + notifications + POs + supplier metrics update inside all-or-nothing MongoDB transactions.
5. **No Rogue Purchasing:** Every recommendation requires human approval, and Inventory Managers can’t approve their own purchases.
6. **No Fake Numbers:** Missing delivery history says *Insufficient Data*. Unbuilt ML models say *Pending Python AI Phase*.
7. **Safe File Handling:** Magic-byte verification blocks disguised executables; SHA-256 fingerprints catch renamed duplicates; downloads require authenticated authorization.
8. **Session Hijack Protection:** Short 15-minute access tokens live only in memory; refresh cookies rotate on every use and immediately revoke the whole session family if replayed.

---

# Part 7: Roadmap — What Happens When We Add BullMQ, Caching & AI

Here is the exact division of labor once we build the remaining phases—notice how cleanly everything snaps into the database foundation we already built:

| Layer | Technology | Plain-English Job |
|---|---|---|
| **Frontend** *(Done)* | React + Vite + Tailwind | Dashboards, forms, tables, Light/Dark themes. Only talks to Express API. |
| **Main Backend** *(Done)* | Node.js + Express + MongoDB | Owns logins, permissions, business rules, database truth, approvals, and audit trail. |
| **Fast Cache & Queue** *(Next)* | **Redis + BullMQ** | Caches dashboard summaries (faster loads) and manages separate background job lines (`document-processing`, `forecasting`, `price-anomaly-detection`, `supplier-risk`, `procurement-optimization`, `simulation`, `model-monitoring`). |
| **Cloud File Storage** *(Next)* | **S3 / MinIO** | Drop-in replacement for local disk storage so uploaded invoices & trained AI model files live safely in private cloud buckets. |
| **Private AI Brain** *(After)* | **Python FastAPI Services** | Separate internal helper service that **cannot** touch MongoDB directly or accept public internet traffic. Node workers send it *only* the needed data, check its answer with strict validation, and save the results to MongoDB! |

Why split Node.js (MERN) and Python (AI)?
- **JavaScript/Node.js** is fantastic for fast web APIs, logins, permissions, transactions, and React UIs.
- **Python** has the world's best mature AI/ML libraries (`PyMuPDF`, `PaddleOCR`, `spaCy`, `Sentence Transformers`, `XGBoost`, `scikit-learn`, `Google OR-Tools`).
- Keeping them strictly separated means a heavy 10-second AI calculation **never** slows down or crashes your main website—and Python can never accidentally bypass your company’s security walls!

---

# Part 8: Your 10-Minute Hands-On Tour (Try This Now!)

Run `npm run dev`, open `http://localhost:5173`, and do this quick walkthrough:

1. **Log in as Admin** (`admin@supplysense.demo` / `Demo@1234`).
   - Check the **Overview** dashboard—notice the yellow *Synthetic Demo Data* pill, 6 KPIs, and 4 charts.
   - Click the **Moon/Sun icon** in the top bar (and also check *Settings → Appearance* for the 3-state selector). Notice the charts, scrollbars, and tables switch smoothly!
2. **Visit Inventory** → notice `PLC-IO-16CH` is *Out of Stock* and `SEN-IND-500` shows **Incoming: 40** from the confirmed open PO! Check the **Movement Ledger** and **Sales History** tabs.
3. **Visit Products → Match Description** → type `"Sensor X500 Industrial Pack"` and click *Find Candidates*. Confirm/reject the match to see human feedback stored.
4. **Visit Suppliers** → notice `Velocity Motion Systems` is *High Risk* and `Zenith New Ventures` honestly says *Insufficient Data*. Click **Compare Suppliers** and pick `SEN-IND-500` to see normalized prices side by side.
5. **Visit Procurement → Recommendations** → click **Review** on any draft, read its exact math rationale, and try deferring or approving one with *"Create Draft PO"* checked—then check the **Purchase Orders** tab and *Settings → Audit Logs*!
6. **Visit Documents** → click **Review** on `sample_bharat_invoice_nov2026.csv` and convert it into a verified **Invoice**.
7. **Sign out and log in as Viewer** (`viewer@supplysense.demo` / `Demo@1234`) → verify all "Add / Record / Approve" buttons disappear because RBAC protects every action!
8. **Open Swagger UI** at `http://localhost:4000/api/docs` to browse every single API endpoint your app exposes.

Whenever you're ready after exploring, tell me which part you want to dive into next (e.g., **Redis + BullMQ + Caching**, **S3/MinIO**, or **Python AI services**), and I’ll walk you through it step by step just as clearly!