# PRODUCT REQUIREMENTS DOCUMENT (PRD)
# SupplySense: AI Procurement & Supplier Risk Intelligence Platform

| Document Metadata | Details |
|---|---|
| Product Name | SupplySense |
| Product Category | AI-powered B2B SaaS / Procurement Intelligence |
| Document Type | Product Requirements Document |
| Version | 1.4 |
| Status | Development Blueprint |
| Target Users | Small and medium-sized businesses, distributors, wholesalers, warehouse managers, procurement teams |
| Development Approach | MERN application using React.js, Express.js, Node.js, MongoDB, JavaScript ES modules, Redis + BullMQ, and independently deployed Python AI/ML services (FastAPI) invoked by Node.js workers |
| Primary Backend Decision | Express.js + Node.js (JavaScript) + MongoDB/Mongoose + Redis/BullMQ |
| AI/ML Runtime | Python AI/ML services (FastAPI) execute OCR, NLP, embeddings, forecasting, anomaly detection, supplier-risk prediction, optimization, simulation, and LLM/RAG tasks; Node.js BullMQ workers invoke them through private authenticated HTTP APIs |
| Database Decision | MongoDB + Mongoose; reference shared entities, embed bounded line items, enforce tenant-scoped indexes and replica-set transactions; use Vector Search or a Python cosine-similarity fallback via the private AI service. |

## Version 1.4 Change Summary

This revision preserves the MERN application architecture from v1.3 and moves the complete AI/ML pipeline to Python services. The public application, database access, job orchestration, and user-facing workflows remain JavaScript-based:

- React.js with Vite and React Router for the frontend.
- Express.js and Node.js using JavaScript ES modules for the application API.
- MongoDB with Mongoose for business data, workflow state, model results, and audit history.
- Redis and BullMQ for asynchronous jobs and workflow orchestration.
- Python AI/ML services using FastAPI, Pydantic, PyMuPDF/PaddleOCR, spaCy/Transformers, Sentence Transformers, XGBoost, scikit-learn, and Google OR-Tools.
- Node.js BullMQ workers call private Python AI services over authenticated internal HTTP APIs. Python services do not consume BullMQ directly and do not write business records to MongoDB; Express/Node remains responsible for tenant-scoped data access and persistence.
- JavaScript and Python share versioned JSON/OpenAPI contracts. Express validates public and persisted business payloads with Zod; Python services validate their own request/response schemas with Pydantic.

## Contents

1. [Executive Summary](#1-executive-summary)
2. [Problem Statement](#2-problem-statement)
3. [Target Audience and User Personas](#3-target-audience-and-user-personas)
4. [Product Scope](#4-product-scope)
5. [Detailed Functional Requirements](#5-detailed-functional-requirements)
6. [Complete AI/ML Architecture](#6-complete-aiml-architecture)
7. [System Architecture](#7-system-architecture)
8. [Backend Workflow Design](#8-backend-workflow-design)
9. [Database Design](#9-database-design)
10. [API Specification](#10-api-specification)
11. [Frontend Requirements and User Experience](#11-frontend-requirements-and-user-experience)
12. [Non-Functional Requirements](#12-non-functional-requirements)
13. [System Security and Data Governance](#13-system-security-and-data-governance)
14. [Data Requirements and Initial Dataset](#14-data-requirements-and-initial-dataset)
15. [AI Model Evaluation and Success Criteria](#15-ai-model-evaluation-and-success-criteria)
16. [Notifications and Alerting](#16-notifications-and-alerting)
17. [Testing Strategy](#17-testing-strategy)
18. [Deployment and DevOps](#18-deployment-and-devops)
19. [Development Roadmap](#19-development-roadmap)
20. [Product Success Metrics](#20-product-success-metrics)
21. [Risks and Mitigation Strategies](#21-risks-and-mitigation-strategies)
22. [MVP Acceptance Checklist](#22-mvp-acceptance-checklist)
23. [Future Enhancements](#23-future-enhancements)
24. [Project Folder Structure](#24-project-folder-structure)
25. [Final Product Definition](#25-final-product-definition)
26. [MERN + Python AI/ML Technical References](#26-mern--python-aiml-technical-references)

---

# 1. Executive Summary

## 1.1 Product Overview

SupplySense is an AI-powered procurement intelligence platform designed to help businesses make better purchasing decisions through intelligent inventory forecasting, supplier performance analysis, price anomaly detection, and automated procurement recommendations.

Businesses that manage inventory and purchase products from multiple suppliers face several operational challenges:

- Predicting how much inventory they will need in the future.
- Identifying products that may run out of stock.
- Recognizing unexpected supplier price increases.
- Identifying unreliable suppliers.
- Determining the optimal time and quantity for purchasing products.
- Managing large numbers of invoices, purchase orders, and supplier records.

These processes are often handled using spreadsheets, manual calculations, and disconnected business applications.

SupplySense brings these activities together into one platform.

It uses a collection of specialized AI/ML models that process procurement documents, understand product information, forecast future demand, identify anomalies, predict supplier delivery risks, and optimize purchasing decisions.

Instead of merely displaying analytical charts, the platform generates actionable procurement recommendations supported by historical data and model predictions.

## 1.2 Product Vision

To create an intelligent procurement assistant that helps businesses understand their inventory position, evaluate supplier reliability, anticipate purchasing risks, and make informed procurement decisions.

## 1.3 Core Value Proposition

SupplySense should help businesses answer five important questions:

1. What products will we need in the future?
2. Which products are at risk of running out of stock?
3. Which suppliers offer competitive and reliable purchasing options?
4. Are there unusual changes in supplier prices or delivery patterns?
5. What should we purchase, from whom, and when?

The system should convert fragmented procurement information into a unified decision-making platform.

## 1.4 Product Principles

The product must follow these principles:

- **Data-driven decisions:** Recommendations must be based on actual inventory, purchasing, sales, and supplier records.
- **AI with explainability:** Users should understand why a recommendation was generated.
- **Human-controlled purchasing:** AI can recommend purchasing actions, but humans must approve them.
- **Reliable processing:** Failed document-processing jobs must not corrupt business records.
- **Security:** Each business must have isolated access to its own data.
- **Modular architecture:** Individual AI models should be independently testable, replaceable, and scalable.
- **Measurable intelligence:** Every predictive model must be evaluated against an appropriate baseline.

---

# 2. Problem Statement

## 2.1 Current Business Problems

### Problem A: Poor inventory forecasting

Businesses frequently make purchasing decisions based on current stock levels or simple assumptions.

They may fail to account for:

- Historical sales patterns.
- Seasonal demand.
- Changes in product popularity.
- Lead times.
- Upcoming promotions.
- Existing purchase orders.

As a result, they may either run out of products or maintain excessive inventory.

### Problem B: Supplier price uncertainty

Suppliers may change their pricing over time.

Procurement managers might not immediately notice when a particular supplier starts charging significantly more than its previous prices or than comparable suppliers.

This can result in unnecessary purchasing expenses.

### Problem C: Supplier delivery uncertainty

Two suppliers may offer the same product at similar prices but have different delivery reliability.

A supplier offering the lowest quotation may not necessarily be the best supplier if it regularly delivers late.

Businesses need a way to evaluate supplier performance using historical delivery information.

### Problem D: Unstructured procurement documents

Businesses receive invoices, quotations, and purchase orders in different formats.

Information is often manually copied into spreadsheets or accounting systems.

This creates:

- Data-entry errors.
- Duplicate records.
- Inconsistent product names.
- Missing information.
- Time-consuming administrative work.

### Problem E: Disconnected decision-making

Inventory forecasting, supplier evaluation, price analysis, and purchasing decisions are frequently performed separately.

There is no unified intelligence system that combines these signals into one recommendation.

## 2.2 Proposed Solution

SupplySense provides a central procurement intelligence platform that:

1. Extracts information from business documents.
2. Converts unstructured information into standardized database records.
3. Matches differently named products to canonical product records.
4. Forecasts future product demand.
5. Detects unusual supplier pricing patterns.
6. Predicts supplier delivery risks.
7. Calculates optimal purchasing quantities and timings.
8. Generates recommendations with explanations and supporting evidence.

---

# 3. Target Audience and User Personas

## 3.1 Primary Target Audience

The first version will target small and medium-sized distributors and wholesalers.

Examples include:

- Electronics component distributors.
- Industrial equipment distributors.
- Electrical goods wholesalers.
- Packaging material distributors.
- Hardware suppliers.
- Small manufacturing businesses with purchasing and inventory operations.

The initial implementation should support a business with approximately:

- 50–500 product SKUs.
- 5–50 suppliers.
- 1–5 warehouses.
- Several months of historical inventory and transaction records.

These are planning assumptions, not hard product limits.

## 3.2 User Personas

### Persona 1: Procurement Manager

**Responsibilities:**
- Managing supplier relationships.
- Preparing purchase orders.
- Comparing quotations.
- Negotiating product prices.
- Planning upcoming purchases.

**Pain points:**
- Difficulty comparing supplier prices.
- Limited visibility into supplier reliability.
- Manual purchase planning.
- Lack of consolidated procurement insights.

**Needs:**
- Supplier comparisons.
- Price anomaly alerts.
- Purchasing recommendations.
- Procurement reports.

### Persona 2: Inventory Manager

**Responsibilities:**
- Monitoring stock levels.
- Tracking stock movements.
- Managing warehouse inventory.
- Preventing shortages and excess stock.

**Pain points:**
- Unpredictable product demand.
- Unexpected stock shortages.
- Manual stock monitoring.

**Needs:**
- Inventory dashboards.
- Demand forecasting.
- Low-stock notifications.
- Recommended reorder quantities.

### Persona 3: Business Owner / Administrator

**Responsibilities:**
- Monitoring company operations.
- Controlling purchasing budgets.
- Approving major purchases.
- Reviewing business performance.

**Pain points:**
- Limited visibility into procurement expenses.
- Difficulty evaluating supplier performance.
- Lack of actionable analytics.

**Needs:**
- Business overview dashboards.
- Purchasing approval workflows.
- Budget monitoring.
- Supplier performance reports.

### Persona 4: Data / Operations Analyst

**Responsibilities:**
- Maintaining business records.
- Uploading historical data.
- Investigating unusual transactions.
- Reviewing AI recommendations.

**Needs:**
- Data import and validation tools.
- Model-generated insights.
- Prediction history.
- Data-quality reports.

---

# 4. Product Scope

The platform will consist of five major functional modules.

| Module | Primary responsibility |
|---|---|
| Document Intelligence | Extract and normalize procurement data |
| Inventory Intelligence | Track stock and predict future demand |
| Supplier Intelligence | Evaluate suppliers and delivery reliability |
| Price Intelligence | Detect unusual pricing patterns |
| Smart Procurement | Optimize purchasing decisions and generate recommendations |

A central AI orchestration layer will coordinate processing between the modules.

## 4.1 MVP Scope

The first release must include:

1. User authentication and organization management.
2. Product and supplier management.
3. Document uploads.
4. OCR and structured information extraction.
5. Product matching and canonical SKU management.
6. Inventory and sales data imports.
7. Demand forecasting.
8. Price anomaly detection.
9. Supplier delivery-risk prediction.
10. Procurement optimization.
11. AI-generated explanations.
12. Dashboard and notifications.
13. Human approval of procurement recommendations.
14. Audit logs and prediction history.
15. Simulation-based evaluation of procurement recommendations against baseline policies.
16. Model performance monitoring.

## 4.2 Out of Scope for MVP

The following features should not be implemented initially:

- Automatic purchasing from suppliers.
- Direct integration with every ERP or accounting platform.
- Automatic supplier payments.
- Blockchain-based supply-chain tracking.
- Fully autonomous procurement agents.
- Mobile applications for iOS and Android.
- Complex international tax compliance.
- Automatic supplier contract negotiations.
- Advanced demand forecasting across thousands of warehouses.

These features can be considered in later releases.

## 4.3 MVP Priority Tiers

The MVP timeline is 10–12 weeks, so the scope in Section 4.1 is delivered in priority order. If the schedule is under pressure, Could items are reduced or deferred first, then Should items. Must items are not deferred.

| Tier | Scope |
|---|---|
| Must | MVP items 1–10 and 13–15, and the dashboard portion of item 12: authentication and organizations, product and supplier management, document upload, OCR and extraction, product matching, inventory and sales imports, demand forecasting, price anomaly detection, supplier delivery-risk prediction, procurement optimization, human approval, audit logs and prediction history, and simulation-based evaluation. |
| Should | MVP item 11 (AI-generated explanations), item 16 (model performance monitoring), the notifications portion of item 12, MongoDB model registry and versioning, and basic Prometheus/Grafana metrics. |
| Could | The AI Procurement Assistant (Module 9), OpenTelemetry distributed tracing, and additional notification channels. |

The AI Procurement Assistant remains fully specified in Module 9 so that it can be built if time permits. The core value proposition in Section 1.3 does not depend on it.

---

# 5. Detailed Functional Requirements

This section defines what each module must do.

## MODULE 1: Authentication and Organization Management

### 5.1 Objective

Allow businesses to create accounts, manage their organization, invite employees, and securely access procurement information.

### 5.2 Features

**FR-001: User Registration**

Users must be able to register using:

- Full name.
- Email address.
- Password.
- Organization name.

The system must validate email uniqueness and enforce password security requirements.

**FR-002: User Login**

Users must be able to log in securely.

The application should support:

- Secure password hashing.
- Access tokens.
- Refresh-token handling.
- Logout.
- Password reset.

**FR-003: Organization Management**

Every user must belong to an organization.

One organization can have multiple employees and warehouses.

**FR-004: Role-Based Access Control**

The system must support at least three roles:

| Role | Permissions |
|---|---|
| Admin | Full organization access and user management |
| Procurement Manager | Manage suppliers, purchases, and recommendations |
| Inventory Manager | Manage products, stock, and inventory records |
| Viewer | Read-only access to authorized information |

The exact permission matrix should be configurable in the backend.

**FR-005: Organization Data Isolation**

A user from one organization must never access another organization's data.

Every business record must be associated with the correct organization.

---

## MODULE 2: Document Intelligence

### 5.3 Objective

Automatically extract structured procurement information from invoices, purchase orders, quotations, and delivery documents.

This module acts as the data-ingestion foundation for the remaining AI modules.

### 5.3.1 Supported Documents

The MVP should support:

- Supplier invoices.
- Purchase orders.
- Supplier quotations.
- Delivery receipts.

Supported file formats:

- PDF.
- PNG.
- JPEG.
- CSV.
- XLSX.

For digital text-based PDFs, extract embedded text where possible before using OCR.

### 5.3.2 Document Upload Workflow

1. User opens the document management page.
2. User selects a document type.
3. User uploads the file.
4. Backend validates file type and size.
5. File is stored in object storage.
6. A processing job is created.
7. The OCR worker extracts text.
8. NLP extraction converts the text into structured fields.
9. Validation checks the extracted information.
10. User reviews the extracted information.
11. Approved information is saved into the corresponding database records.

### 5.3.3 OCR Extraction

**FR-006:** The system must extract text from uploaded documents.

**FR-007:** The system must identify important document sections, tables, and key-value fields.

**FR-008:** The system must preserve the original document for future reference.

**Suggested Python tools:**
- `PyMuPDF` to extract embedded text and metadata from digital PDFs.
- `PaddleOCR` for scanned invoices, page images, text detection, and recognition.
- `pytesseract` may be used as a lightweight fallback for simple image OCR where appropriate.
- PyMuPDF page rendering or `pdf2image` for converting scanned PDF pages into images before OCR.

**Important limitation:** OCR quality varies with scan resolution, skew, tables, handwriting, and document layout. Preserve page/region references and require human review for low-confidence or financially important fields. Pin a compatible Python and PaddleOCR/PaddlePaddle environment in the AI service container.


### 5.3.4 NLP Entity Extraction

The NLP system must identify:

| Entity | Example |
|---|---|
| Invoice number | INV-1045 |
| Supplier name | ABC Electronics |
| Invoice date | 15 November 2026 |
| Product description | Industrial Sensor X |
| Quantity | 500 |
| Unit price | ₹240 |
| Tax | 18% |
| Total amount | ₹1,41,600 |
| Payment terms | Net 30 days |
| Tax registration number | Supplier TRN (UAE) or GSTIN (India), where present |

The application must also support:

- Currency identification.
- Unit identification.
- Discount extraction.
- Tax extraction.
- Document type classification.
- Multi-currency support (for example INR, AED, and USD), with the currency stored per document and per transaction.

Arabic/English bilingual invoices may be included in the sample dataset as a stretch goal.

Use Python NLP libraries such as spaCy or Hugging Face Transformers for entity extraction, with a Python LLM provider SDK for document layouts that require contextual interpretation. The Express.js API must validate public and persisted business payloads with shared Zod schemas. Python AI services must validate their internal request and response schemas with Pydantic. Never treat OCR text or an LLM response as trusted data without schema validation and business-rule checks.

### 5.3.5 Extraction Confidence

Each extracted field should contain:

- Extracted value.
- Confidence score, when available.
- Source document reference.
- Page or region reference, where supported.
- Validation status.

Low-confidence or contradictory fields should be highlighted for manual verification.

### 5.3.6 Duplicate Document Detection

**FR-009:** The system must detect previously uploaded documents.

Suggested mechanisms:

- Cryptographic file hash.
- Organization ID.
- Supplier ID.
- Invoice number.
- Invoice date and total amount.

Do not rely on filename comparison alone.

### 5.3.7 Document Processing States

Every document must have a processing status:

- Uploaded.
- Queued.
- Processing.
- Awaiting review.
- Completed.
- Failed.
- Rejected.

### 5.3.8 Acceptance Criteria

- A supported PDF or image can be uploaded.
- OCR extracts readable text.
- The extraction pipeline identifies important invoice fields.
- Extracted records can be reviewed and edited.
- Duplicate processing does not create duplicate financial records.
- Failed processing jobs display a useful error state.
- Original documents remain accessible to authorized users.

---

## MODULE 3: Product Intelligence and Matching

### 5.4 Objective

Create a standardized product catalog by matching different supplier descriptions to the same canonical product.

### 5.4.1 Problem

Different suppliers may describe the same product differently.

Example:

| Supplier | Product description |
|---|---|
| Supplier A | Industrial Sensor X |
| Supplier B | Sensor X Industrial Pack |
| Supplier C | Industrial X Sensor Model 500 |

A string-based matching system may treat these as three different products.

### 5.4.2 Product Matching Pipeline

**Step 1: Product Description Extraction**

Extract product name, brand, model number, dimensions, unit, packaging, and technical specifications.

**Step 2: Embedding Generation**

Convert product descriptions into vector embeddings using the Python `sentence-transformers` library with a sentence embedding model such as `all-MiniLM-L6-v2` (384-dimensional output). The Python service returns the embedding to the Node.js worker, which stores it in the MongoDB product or supplier-product document.

**Step 3: Similarity Search**

Use MongoDB Vector Search (`$vectorSearch`) on a supported MongoDB deployment. The Express/Node data layer performs the vector query and must include an `organizationId` filter. For local development or small catalogs where a vector index is not configured, retrieve a narrowed, tenant-scoped candidate set through MongoDB indexes and send the narrowed candidate set to the Python matching service for cosine-similarity scoring. Python generates embeddings but does not query or write MongoDB directly.

**Step 4: Attribute Comparison**

Compare additional structured fields:

- Manufacturer.
- Model number.
- Dimensions.
- Technical specifications.
- Unit of measurement.
- Package quantity.

**Step 5: Match Classification**

The system should classify candidates into:

- High-confidence match.
- Possible match.
- Uncertain match.
- No match.

**Step 6: Human Confirmation**

Users must be able to confirm, reject, or correct uncertain product matches.

Every confirmation, rejection, or correction must be stored with the original candidate, its evidence, the reviewer, and the decision as labeled feedback. This feedback is used to measure matching quality over time and to tune similarity thresholds or retrain matching components.

### 5.4.3 Functional Requirements

**FR-010:** Every canonical product must have a unique SKU within its organization.

**FR-011:** Multiple supplier descriptions may map to the same canonical product.

**FR-012:** The system must maintain supplier-specific product descriptions and pricing.

**FR-013:** Matching decisions must be stored with their evidence and confidence.

**FR-014:** Users must be able to manually merge or separate product records with an audit trail.

### 5.4.4 Important Business Rule

Embedding similarity must never be treated as proof that two products are identical.

Two products may have similar names but different specifications.

The final matching decision must combine semantic similarity with structured attribute checks.

### 5.4.5 Acceptance Criteria

- The system can suggest similar products.
- Existing canonical products appear as matching candidates.
- Users can confirm or reject suggested matches.
- Confirmed matches update the canonical product relationship.
- Product specifications and units are preserved.
- Matching decisions are traceable.
- User decisions are retained as labeled feedback for evaluation.

---

## MODULE 4: Inventory Intelligence

### 5.5 Objective

Provide an accurate view of inventory and predict future product requirements.

### 5.5.1 Inventory Management

The system must support:

- Product stock levels.
- Warehouse-level stock.
- Stock additions.
- Stock deductions.
- Stock adjustments.
- Reserved inventory.
- Incoming inventory.
- Inventory movement history.

Each stock movement must be recorded.

### 5.5.2 Inventory Position

For procurement planning, the system should distinguish physical stock from stock actually available for use.

A useful inventory-position formula is:

**Inventory Position = On-hand Stock + Confirmed Incoming Stock - Reserved Stock**

The system should also track available-to-promise stock separately if required.

A stock snapshot should not be mistaken for sales history. Demand forecasting requires actual consumption or sales observations, including periods when stock was unavailable.

### 5.5.3 Inventory Alerts

The application should identify:

- Low stock.
- Critical stock.
- Overstock.
- Out-of-stock products.
- Products approaching their reorder point.

Alert thresholds may initially be configured per product and warehouse.

---

## MODULE 5: AI DEMAND FORECASTING

### 5.6 Objective

Predict future product demand using historical sales and inventory consumption data.

This is one of the platform's most important ML capabilities.

### 5.6.1 Model Inputs

The forecasting model should consider:

- Historical daily or weekly sales.
- Historical consumption.
- Product SKU.
- Warehouse.
- Day of week.
- Month.
- Seasonal trends.
- Holidays, where relevant.
- Promotions, if available.
- Product availability.
- Historical sales trends.

### 5.6.2 Suggested Models

The system should support experimentation with:

1. Moving-average baseline implemented in Python.
2. Seasonal-naive baseline implemented in Python.
3. Exponential-smoothing baseline using Python statistical libraries such as statsmodels.
4. A global XGBoost forecasting model trained across products and warehouses using lag, rolling-window, product, warehouse, and calendar features.

For the MVP, compare the deterministic baselines with a global XGBoost model using quantile regression to produce P10, P50, and P90 demand estimates. XGBoost's `reg:quantileerror` objective supports quantile loss. Quantile crossing can occur, so validate that P10 ≤ P50 ≤ P90 before the forecast is consumed by procurement optimization and apply a documented correction strategy if necessary.

Do not assume that a more complex model will outperform a simple seasonal baseline. Retain the best model only when time-based backtesting supports the choice.

### 5.6.3 Forecasting Workflow

1. Retrieve historical demand records.
2. Validate missing and inconsistent observations.
3. Create time-based features.
4. Generate lag variables.
5. Create rolling-average features.
6. Train or load the appropriate model.
7. Generate future demand predictions.
8. Calculate prediction intervals (for example P10/P50/P90 quantiles). Interval output is required for the forecasts consumed by the optimization engine.
9. Store forecast results.
10. Display forecasts on the dashboard.

### 5.6.4 Forecast Granularity

Initial support:

- Daily or weekly historical demand.
- Weekly forecasting output.
- Forecast horizons of 7, 14, 30, and 90 days.

The forecast should be generated separately for each product and warehouse combination where sufficient data exists.

### 5.6.5 Model Evaluation

The forecasting pipeline must evaluate:

- MAE.
- RMSE.
- WAPE.
- Forecast bias.
- Prediction-interval coverage (for example, whether a nominal 80% interval contains roughly 80% of actual outcomes).
- Pinball (quantile) loss, where quantile forecasts are used.

Avoid relying only on MAPE because it can behave poorly when demand is zero or close to zero.

Use time-based backtesting rather than randomly splitting time-series records.

### 5.6.6 Insufficient Historical Data

If a product has insufficient history:

- Display a data-insufficient warning.
- Fall back to a configurable baseline or business-defined minimum-stock policy.
- Do not produce falsely confident predictions.
- Clearly indicate that the recommendation is based on limited information.

### 5.6.7 Functional Requirements

**FR-015:** The system must generate future demand forecasts.

**FR-016:** Forecasts must be associated with product, warehouse, period, and model version.

**FR-017:** Users must be able to view historical demand alongside predicted demand.

**FR-018:** Model-based forecasts must store and display uncertainty information (lower and upper bounds). Baseline fallback forecasts must indicate that no interval is available.

**FR-019:** Users must be able to trigger a forecast refresh.

**FR-020:** The system must retain previous forecast versions for comparison.

**FR-021:** The system must compare realized demand with previously generated forecasts as actual data becomes available, and record the resulting error metrics (see Section 6.6).

### 5.6.8 Acceptance Criteria

- Forecasting works on historical sales data.
- Forecasts are stored in the database.
- The interface shows historical and predicted demand.
- Evaluation results are recorded.
- Insufficient-data cases produce warnings.
- Users can identify the model version behind a prediction.

---

## MODULE 6: PRICE INTELLIGENCE AND ANOMALY DETECTION

### 5.7 Objective

Identify unusually high or low purchasing prices and potentially abnormal supplier purchasing patterns.

### 5.7.1 Problem

Supplier prices may change because of market conditions, discounts, product specifications, quantity differences, or negotiation.

Procurement managers need to identify transactions that deserve investigation.

### 5.7.2 Model

Primary model:

- Scikit-learn `IsolationForest` implemented in Python.

Supporting approaches:

- Robust statistical methods.
- Median and interquartile-range comparisons.
- Supplier-level and SKU-level price trends.

### 5.7.3 Model Inputs

- Canonical product SKU.
- Supplier ID.
- Normalized unit price.
- Quantity.
- Purchase date.
- Historical price.
- Currency.
- Discounts.
- Tax treatment.
- Product specification.
- Supplier-specific price history.

### 5.7.4 Price Normalization

Prices must be normalized before comparing transactions.

For example:

A supplier may quote ₹1,000 for a pack of 10 units while another quotes ₹120 per unit.

The system must convert both into a comparable price basis before detecting anomalies.

Comparisons must account for:

- Unit of measurement.
- Packaging quantity.
- Currency.
- Taxes.
- Discounts.
- Product specifications.

### 5.7.5 Anomaly Detection Workflow

1. Retrieve historical purchase transactions.
2. Normalize price data.
3. Build product and supplier features.
4. Train or load the anomaly detector.
5. Score recent purchase transactions.
6. Compare results with historical patterns.
7. Create anomaly records.
8. Notify procurement managers.

### 5.7.6 Output

Every anomaly should include:

- Transaction ID.
- Product SKU.
- Supplier.
- Observed price.
- Reference price or historical range.
- Anomaly score.
- Date.
- Detection model version.
- Explanation of the comparison.
- Review status.

### 5.7.7 User Actions

Users should be able to:

- Review an anomaly.
- Mark it as legitimate.
- Mark it as requiring investigation.
- Add notes.
- Dismiss an alert with a reason.

Reviewer decisions (legitimate, requires investigation, or dismissed with a reason) must be stored as labeled data. They are used to measure precision and false-positive rate and to tune detection thresholds.

### 5.7.8 Important Business Rule

An unusual price is not necessarily incorrect.

A supplier might be charging more because of a genuine market shortage or a change in product specifications.

The system must flag unusual transactions for investigation, not accuse suppliers of misconduct.

### 5.7.9 Acceptance Criteria

- The system can score purchasing transactions.
- Unusual prices appear in a dedicated dashboard.
- Users can view the historical comparison.
- Users can label alerts.
- Duplicate anomaly notifications are controlled.
- Model performance can be evaluated on labeled examples.

---

## MODULE 7: SUPPLIER INTELLIGENCE AND RISK PREDICTION

### 5.8 Objective

Evaluate supplier performance and predict the probability of late deliveries.

### 5.8.1 Supplier Data

The system must maintain:

- Supplier identity.
- Contact information.
- Products supplied.
- Historical quotations.
- Purchase order history.
- Promised delivery dates.
- Actual delivery dates.
- Delivered quantities.
- Order cancellations.
- Quality issues, when recorded.

### 5.8.2 Risk Prediction Model

Primary model:
- XGBoost binary classifier trained on point-in-time supplier/order features.

Baseline:
- Scikit-learn `LogisticRegression`, with probability calibration where required.

The neural classifier must be compared with the baseline. If the simpler model performs as well or better on the validation data, use the simpler model for the MVP.

### 5.8.3 Prediction Target

The model should predict whether a particular purchase order, or a supplier-order combination, is likely to arrive late.

For the initial model, define:

**Late Delivery = Actual Delivery Date is later than the Promised Delivery Date**

Any grace period must be explicitly configurable and consistently applied.

### 5.8.4 Input Features

- Supplier historical late-delivery rate.
- Average delivery delay.
- Delivery-time variability.
- Number of historical orders.
- Order quantity.
- Product category.
- Season.
- Recent supplier performance.
- Quoted lead time.
- Historical fulfillment rate.

Features must be generated using only information available at the prediction time.

### 5.8.5 Output

For a given supplier-order combination:

- Predicted probability of late delivery.
- Risk category.
- Model version.
- Relevant supporting performance metrics.
- Prediction timestamp.

Risk categories can initially be based on calibrated probability thresholds.

For example:

| Probability of late delivery | Initial category |
|---|---|
| Below 20% | Low |
| 20–50% | Medium |
| Above 50% | High |

These thresholds must be validated and configurable rather than treated as universal truths.

### 5.8.6 Evaluation

- Precision.
- Recall.
- F1 score.
- ROC-AUC.
- PR-AUC.
- Probability calibration.
- Performance by supplier and product category.

The system should account for the fact that some suppliers may have very few historical orders.

For suppliers with insufficient evidence, show an insufficient-data state rather than an unsupported risk score.

### 5.8.7 Acceptance Criteria

- Supplier delivery history is maintained.
- The model predicts late-delivery probability for supported records.
- Predictions are stored with model versions.
- Users can view supporting supplier performance data.
- Insufficient history is handled transparently.
- Prediction performance can be evaluated.

---

## MODULE 8: SMART PROCUREMENT OPTIMIZATION

### 5.9 Objective

Combine demand forecasts, current stock, supplier information, pricing, lead times, and purchasing constraints to recommend optimal purchasing actions.

This module converts predictions into business decisions.

### 5.9.1 Inputs

The optimization engine should receive:

**Inventory information**
- Current physical stock.
- Reserved stock.
- Confirmed incoming stock.
- Expected demand.
- Safety-stock requirements.

**Supplier information**
- Supplier ID.
- Product availability.
- Unit price.
- Lead time.
- MOQ.
- Delivery-risk score.
- Maximum supply capacity, where known.

**Business constraints**
- Purchasing budget.
- Warehouse capacity.
- Minimum order quantity.
- Preferred suppliers.
- Product purchasing restrictions.

### 5.9.2 Basic Reorder Logic

Reorder point:

**Reorder Point = Expected Lead-Time Demand + Safety Stock**

A simple safety-stock approach can use demand variability and expected replenishment time.

For a more advanced implementation, calculate safety stock using the variability in demand and lead time.

In SupplySense, safety stock must use the forecast uncertainty (the spread between the lower and upper forecast bounds) together with the supplier's delivery-risk score and lead-time variability. A wider forecast interval or a higher late-delivery probability should increase the required safety stock, and this relationship must be visible in the recommendation's supporting data.

The reorder point should be treated as a planning signal, not an automatic purchase order.

### 5.9.3 Example

Suppose:

| Parameter | Value |
|---|---:|
| Forecast demand over next 14 days | 200 units |
| Current on-hand stock | 100 units |
| Reserved stock | 20 units |
| Incoming confirmed stock | 30 units |
| Safety stock target | 40 units |

Projected available inventory position:

100 + 30 - 20 = 110 units.

Indicative additional quantity needed to cover the forecast horizon and safety stock:

200 + 40 - 110 = 130 units.

Therefore, an initial requirement of approximately 130 units is identified.

The final order quantity may change depending on:

- Supplier MOQ.
- Pack size.
- Budget.
- Lead time.
- Expected consumption during replenishment.
- Warehouse capacity.
- Other purchasing constraints.

### 5.9.4 Optimization Model

Use Google OR-Tools (Python) with an appropriate linear, mixed-integer, or constraint-programming solver for the procurement model. Validate every returned solution independently against the hard business constraints.

The objective could minimize:

**Total Procurement Cost = Product Purchase Cost + Delivery Cost + Estimated Holding Cost + Risk-Related Penalty**

Subject to constraints such as:

- Required inventory coverage.
- Supplier availability.
- Minimum order quantities.
- Supplier maximum capacity.
- Budget restrictions.
- Storage limitations.
- Permitted supplier-product relationships.

Risk penalties should be configurable and should not replace hard delivery or feasibility constraints.

### 5.9.5 Supplier Selection

The system should not automatically choose the cheapest supplier.

It should compare total procurement cost and delivery reliability.

For example:

| Metric | Supplier A | Supplier B |
|---|---:|---:|
| Unit price | ₹240 | ₹225 |
| Expected delivery | 5 days | 12 days |
| Late-delivery risk | 15% | 45% |
| MOQ | 50 | 100 |

Supplier B has a lower price, but Supplier A may be a better fit where the product is urgently required.

The optimization engine must consider the trade-off.

### 5.9.6 Recommendation Output

A recommendation must contain:

- Product SKU.
- Warehouse.
- Suggested order quantity.
- Preferred supplier.
- Expected procurement cost.
- Suggested purchase date.
- Expected delivery date.
- Inventory coverage.
- Supporting demand forecast.
- Supplier risk information.
- Price comparison.
- Optimization constraints.
- Recommendation explanation.

### 5.9.7 Human Approval

Every recommendation must require authorized user approval.

Supported actions:

- Approve.
- Reject.
- Modify quantity.
- Change supplier.
- Add comments.
- Mark as deferred.

The approval action must be recorded with the user ID, timestamp, and decision.

### 5.9.8 Acceptance Criteria

- Recommendations use verified inventory and supplier records.
- All purchasing constraints are evaluated.
- The optimization engine produces feasible recommendations.
- Recommendations show supporting inputs.
- Safety stock reflects forecast uncertainty and supplier delivery risk.
- Users can modify or reject suggestions.
- The system does not place orders automatically.

---

## MODULE 9: AI PROCUREMENT ASSISTANT

**Priority tier:** Could (see Section 4.3). This module is time-boxed and may be delivered in reduced form or deferred if earlier phases are behind schedule.

### 5.10 Objective

Provide a conversational interface that explains procurement information and helps users understand model outputs.

### 5.10.1 Example User Queries

- Which products may run out of stock next month?
- Which supplier has the highest delivery-risk score?
- Why is Industrial Sensor X being recommended for reorder?
- Show recent unusual supplier price changes.
- Compare Supplier A and Supplier B.
- Which products have insufficient historical data for forecasting?
- What is the expected procurement requirement for next month?

### 5.10.2 AI Architecture

The assistant should use:

- An LLM for natural-language understanding and explanation.
- Backend tools for retrieving structured procurement information.
- MongoDB for transactional data.
- MongoDB Vector Search for semantic product matching and document retrieval; the Express/Node data layer performs tenant-scoped retrieval.
- Mongoose for standard Express.js data access, schema validation, indexes, and model definitions; use MongoDB aggregation pipelines for Vector Search queries and the native MongoDB driver for features not directly represented by Mongoose.
- A private Python FastAPI AI service for embeddings, reranking (where used), and LLM/RAG inference. Express supplies tenant-authorized facts and retrieved document passages to the service; the Python service does not query MongoDB directly.
- RAG for answering questions about supporting documents and procurement policies.

### 5.10.3 Tool-Based Architecture

Instead of allowing the LLM unrestricted access to the database, provide controlled backend functions.

Example tools:

- `get_inventory_status(sku, warehouse_id)`
- `get_demand_forecast(sku, horizon)`
- `get_supplier_risk(supplier_id)`
- `get_price_anomalies(sku, date_range)`
- `compare_suppliers(sku)`
- `get_recommendation(recommendation_id)`
- `get_procurement_policy(policy_id)`

Each tool must enforce organization and user permissions.

### 5.10.4 LLM Responsibilities

The LLM may:

- Explain an existing recommendation.
- Summarize supplier comparisons.
- Describe detected anomalies.
- Explain forecast trends.
- Retrieve relevant procurement policies.
- Generate natural-language reports.

The LLM must not independently invent:

- Stock quantities.
- Supplier probabilities.
- Product prices.
- Forecast values.
- Purchase recommendations.

All numerical results must come from validated backend responses.

### 5.10.5 Grounded Responses

Where the assistant makes a factual statement, it should link to the underlying records or evidence.

For example:

"Supplier B has a higher late-delivery risk based on 38 late deliveries across 100 historical orders."

The user should be able to open the relevant supplier performance data.

### 5.10.6 Acceptance Criteria

- Users can submit natural-language queries.
- The assistant retrieves authorized procurement information.
- The assistant uses actual model outputs.
- Responses identify relevant evidence.
- The assistant does not access other organizations' records.
- Unsupported questions are answered with appropriate limitations.

---

# 6. COMPLETE AI/ML ARCHITECTURE

This section describes the technical responsibilities of each model.

## 6.1 AI Model Inventory

| Stage | Python model / technology | Responsibility |
|---|---|---|
| 1 | PyMuPDF + PaddleOCR (optional pytesseract fallback) | Extract digital PDF text, render/inspect scanned pages, and run OCR |
| 2 | spaCy / Hugging Face Transformers + Pydantic; Python LLM SDK where needed | Identify invoice, supplier, product, quantity, price, tax, and date entities |
| 3 | Sentence Transformers (`all-MiniLM-L6-v2` or a validated alternative) | Generate product-description embeddings for semantic matching |
| 4 | XGBoost quantile regression + Python forecasting baselines | Forecast product demand and produce P10/P50/P90 outputs |
| 5 | Scikit-learn `IsolationForest` + robust statistical baselines | Detect price anomalies |
| 6 | XGBoost classifier + scikit-learn logistic-regression/calibration baseline | Predict supplier delivery risk |
| 7 | Google OR-Tools (Python) | Optimize procurement actions using LP/MIP/constraint programming |
| 8 | Python LLM SDK + RAG context supplied by Express/MongoDB retrieval | Explain results and answer procurement questions |

These are separate specialized systems rather than eight copies of the same LLM.

## 6.2 Python AI/ML Feasibility and Implementation Choices

The main product remains MERN and is implemented in JavaScript. The complete AI/ML pipeline runs in Python because the selected OCR, NLP, embeddings, forecasting, anomaly-detection, classification, and optimization libraries have mature Python support. Python is confined to private AI services; it does not replace Express, MongoDB, Mongoose, Redis, or BullMQ.

| Capability | Python implementation | Feasibility and limitation |
|---|---|---|
| OCR and PDF text | PyMuPDF, PaddleOCR, optional pytesseract | Suitable for PDF text extraction and OCR on common invoice layouts. Tables, poor scans, handwriting, and unusual layouts still require review and evaluation. |
| Structured NLP extraction | spaCy / Transformers, Pydantic, optional hosted LLM Python SDK | Suitable for entity extraction and structured document understanding. Validate every extracted field and keep evidence/page references. |
| Product embeddings | Sentence Transformers, for example `all-MiniLM-L6-v2` | Mature Python embedding ecosystem. Embedding dimensions must match the configured MongoDB vector index. |
| Vector retrieval | MongoDB Vector Search performed by the Express/Node data layer | Python creates embeddings; Node stores them and performs tenant-scoped MongoDB retrieval. This avoids giving AI services direct database credentials. |
| Demand forecasting | XGBoost quantile regression (`reg:quantileerror`) with moving-average, seasonal-naive, and exponential-smoothing baselines | Suitable for a global model across products/warehouses. XGBoost quantile regression is available in supported releases; validate quantile crossing and prediction-interval coverage. |
| Price anomaly detection | Scikit-learn `IsolationForest` plus IQR/median baselines | Mature unsupervised anomaly-detection implementation. Requires labeled holdouts and reviewer feedback to tune false positives. |
| Supplier delivery risk | XGBoost classifier, scikit-learn LogisticRegression baseline, and probability calibration | Suitable for tabular classification. Small or imbalanced datasets may favor the simpler baseline; use point-in-time features and temporal evaluation. |
| Procurement optimization | Google OR-Tools (Python) | Suitable for linear, mixed-integer, and constraint-optimization formulations. Independently validate all hard constraints after solving. |
| LLM explanation and RAG | Python provider SDK; retrieval context supplied by the Node.js application | Feasible. The LLM explains validated outputs; it must not calculate authoritative quantities or supplier risk values. |
| Model registry and tracking | MongoDB `modelVersions`, `modelRuns`, and `modelPerformanceSnapshots` collections; model artifacts in private object storage | Keeps the product's existing MongoDB-native registry while Python handles training and inference. Store artifact checksums and version metadata. |

**Python environment:** Use a dedicated `ai-services/` Python project with a pinned Python version (for example, Python 3.11 or 3.12 after verifying package compatibility), `pyproject.toml`, and a lockfile managed by `uv`. Keep Python dependencies isolated from the Node.js workspaces.

**Model training versus inference:** Training and inference are both Python. Training jobs run in dedicated Python service containers/processes with bounded concurrency. BullMQ remains the scheduler and execution orchestrator, but Python services never consume BullMQ jobs directly.

**External AI APIs:** A hosted LLM or managed OCR API may be called through a Python SDK if local model quality is insufficient. Keep a provider adapter so the vendor can be changed. Document API cost, data-processing terms, retention, and network dependency.

## 6.3 AI Pipeline Dependency Graph

The logical workflow is:

**Document ingestion → OCR → NLP extraction → Product matching → Business data validation**

Once standardized data is available:

**Demand forecasting + Price anomaly detection + Supplier risk prediction**

These can run independently or in parallel.

Their results are passed to:

**Procurement optimization → Recommendation validation → LLM explanation → Human approval**

This should be implemented as a workflow graph with explicit dependencies.

## 6.4 Model Output Standard

Every model service should return structured information.

A prediction record should generally include:

- Organization ID.
- Entity ID.
- Model name.
- Model version.
- Input data reference.
- Prediction output.
- Confidence or uncertainty information, where applicable.
- Processing timestamp.
- Evaluation metadata, where relevant.
- Status.

For example, a demand forecast should be a collection of records for specific dates or periods, not just a sentence generated by an LLM.

## 6.5 Model Versioning and Registry

The system must record which model version produced each prediction.

Use a lightweight MongoDB-backed model registry managed through the Express application rather than requiring MLflow or a separate model-tracking service. Python AI services report model metadata, artifact references, and evaluation results to Node.js; the Express application validates and persists registry records.

Recommended collections:

- `modelVersions`: model name, semantic version, task, runtime library, training-data window, feature schema version, artifact URI, evaluation metrics, status, and creation timestamp.
- `modelRuns`: run ID, model version, organization/scope, training or inference parameters, input cutoff, metrics, duration, and status.
- `modelPerformanceSnapshots`: time-windowed evaluation metrics for deployed model versions.

Store Python model artifacts (for example XGBoost model files, scikit-learn joblib artifacts, tokenizer/configuration files, and embedding-model identifiers) in private S3-compatible object storage (or MinIO locally). Store artifact references, versions, and checksums in MongoDB.

The model registry must support candidate, champion, retired, and rolled-back states. A prediction must retain the model version and feature-schema version that generated it.

---

## 6.6 Model Monitoring and Retraining

Predictions are only useful while the models behind them remain accurate. The MVP must include a minimal monitoring and retraining loop implemented in Python AI services and triggered by Node.js BullMQ jobs.

- **Forecast monitoring:** As actual demand becomes available, a scheduled BullMQ job compares it with earlier forecasts and records WAPE, bias, pinball loss, and prediction-interval coverage per model version.
- **Supplier-risk and anomaly monitoring:** Track calibration of late-delivery probabilities, and review-acceptance/false-positive rates of anomaly alerts, using labeled reviewer decisions.
- **Retraining triggers:** Retrain on a configured schedule and when monitored error exceeds a configured threshold relative to the baseline.
- **Champion/challenger promotion:** A retrained model is registered as a candidate and promoted only if it outperforms the current model in time-based backtesting. Previous versions are retained so historical recommendations remain explainable and rollback is possible.
- **Execution:** Monitoring and retraining are triggered by scheduled BullMQ jobs. Node.js workers call private Python FastAPI endpoints for model training, evaluation, and inference. Python services return structured results; Node.js validates and persists them in MongoDB.

Model training must not run inside an Express request handler. Use separate worker processes and bounded concurrency so CPU-heavy training does not block API event-loop responsiveness.

Advanced drift detection and automated model selection remain future enhancements (Section 23).

---

## 6.7 Simulation and Policy Backtesting

SupplySense must demonstrate that its recommendations improve purchasing outcomes, not only that its models are accurate. A simulation harness evaluates the full recommendation policy.

- Replay a historical or synthetic period day by day. At each simulated day, the policy may only use data available up to that day (no look-ahead).
- Compare SupplySense's recommended policy against baseline policies, such as a fixed reorder point and a min/max policy.
- Draw supplier delays from each supplier's historical delivery behavior, using a configurable random seed so runs are reproducible.
- Report stockout frequency, fill rate, inventory holding cost, purchase cost, and total cost.
- Store each run with its parameters and results (`simulation_runs`) and expose it through the simulation APIs.
- Run long simulations as asynchronous jobs through the `simulation` queue.

Simulation results must be labeled as simulated, and must not be presented as verified real-world savings.

---

# 7. SYSTEM ARCHITECTURE

## 7.1 Architectural Approach

Use a **MERN architecture: React.js frontend, Express.js/Node.js backend, and MongoDB database, with Redis + BullMQ for background processing and private Python AI/ML services**.

The main backend remains a modular Express.js application written in modern JavaScript (ES modules). It owns the public REST APIs, authentication, organization access control, procurement business rules, MongoDB access, BullMQ job creation, durable workflow state, notifications, and approval workflows.

Background workers run as separate Node.js processes or containers so they can scale independently from the API. Those workers consume BullMQ jobs and call the appropriate private Python FastAPI service over authenticated internal HTTP. Python AI services perform model training/inference and return structured results; Node.js validates and persists those results. Python services do not consume BullMQ directly, do not expose public endpoints, and do not write business records to MongoDB.

Do not begin with a large microservices architecture. Keep the Express API and domain modules in a modular monolith, keep BullMQ worker processes independently runnable, and begin with a small number of Python AI service containers grouped by workload. Split them further only when model dependencies, resource needs, or scaling patterns justify it.

The application layer remains JavaScript. The complete AI/ML runtime is Python, using libraries such as PaddleOCR, PyMuPDF, spaCy, Transformers, Sentence Transformers, XGBoost, scikit-learn, and Google OR-Tools as described in Section 6.2.

This division gives the product clear ownership boundaries:

- **React.js:** User interface, dashboards, document upload, review workflows, and job progress.
- **Express.js / Node.js:** Public REST APIs, authentication, authorization, request validation, business rules, MongoDB persistence, queue creation, workflow orchestration, notifications, and approvals.
- **BullMQ / Redis:** Asynchronous execution, retries, delayed and scheduled work, concurrency controls, and job dependency management.
- **Python AI/ML services (FastAPI):** OCR, embeddings, NLP extraction, forecasting, anomaly detection, supplier-risk inference, procurement optimization, simulation, and LLM/RAG inference.
- **MongoDB:** Source of truth for business records, workflow state, model outputs, approvals, and audit history.
- **S3-compatible object storage:** Original uploads, generated reports, tenant-scoped training/inference data extracts, and model artifacts where appropriate.

Keep the public API stateless where practical. Scale API replicas, BullMQ worker replicas, and Python AI service replicas independently according to workload.

## 7.2 Technology Stack

| Component | Technology | Responsibility |
|---|---|---|
| Frontend | React.js, JavaScript (ES modules) | User interface and dashboards |
| Frontend Tooling | Vite, React Router | Development/build tooling and client-side routing |
| UI Styling | Tailwind CSS | Responsive application styling |
| Main Backend | Node.js, Express.js, JavaScript | Public APIs, application logic, access control, and business workflows |
| API Validation | Zod | Runtime validation for public API, request, response, configuration, and job payload schemas |
| ODM | Mongoose | MongoDB models, schema validation, indexes, and database access |
| Database | MongoDB 8.2+ or MongoDB Atlas | Business records, workflow state, model outputs, and audit history |
| Vector Search | MongoDB Vector Search; Python cosine-similarity fallback via the private AI service | Tenant-scoped product matching and semantic document retrieval |
| Cache / Queue Broker | Redis | BullMQ job storage and optional short-lived caching |
| Background Jobs | BullMQ | Asynchronous jobs, retries, scheduling, concurrency, and workflow processing |
| AI Service API | Python + FastAPI (private/internal only) | Private inference and training endpoints for Python AI/ML services |
| AI Service Validation | Pydantic | Validation of Python service request/response contracts |
| OCR / PDF | PyMuPDF, PaddleOCR, optional pytesseract | PDF text extraction, page processing, and OCR |
| NLP / Embeddings | spaCy, Hugging Face Transformers, Sentence Transformers | Entity extraction, embeddings, and selected pretrained NLP tasks |
| ML / Forecasting | XGBoost, scikit-learn, statsmodels | Demand forecasting, supplier-risk prediction, and statistical baselines |
| Anomaly Detection | scikit-learn IsolationForest + robust statistical baselines | Price anomaly scoring |
| Optimization | Google OR-Tools (Python) | Linear, mixed-integer, and constraint-based procurement optimization |
| LLM | Python SDK for selected hosted provider; provider adapter | Structured extraction, explanation, and RAG responses |
| Model Registry | MongoDB collections + private object storage | Model versioning, run metadata, and model artifacts |
| File Storage | AWS S3 or MinIO locally | Private document, tenant-scoped data extract, and artifact storage |
| Python Environment | Python 3.11/3.12 (pinned), `uv`, `pyproject.toml` | Reproducible AI-service dependencies and environments |
| Containerization | Docker | Reproducible frontend, API, Node worker, and Python AI-service environments |
| CI/CD | GitHub Actions | Automated JavaScript and Python checks, tests, builds, and deployments |
| Monitoring | Prometheus, Grafana | Infrastructure, API, queue, worker, and AI-service metrics |
| Tracing | OpenTelemetry for Node.js and Python | Request and job tracing across service boundaries |
| Logging | Pino (Node.js) and structured Python logging | Searchable API, worker, and AI-service logs |

**Node.js version:** Pin a supported Node.js LTS version in `.nvmrc` or `.node-version` for the React, Express, and BullMQ application.

**Python version:** Pin Python 3.11 or 3.12 for the AI service only after verifying compatibility with the selected PaddleOCR, XGBoost, scikit-learn, Sentence Transformers, and OR-Tools versions. Use `uv` and a committed lockfile for reproducible installation.

**MongoDB deployment note:** Use a MongoDB replica set for local development and testing, even if it is a single-node replica set. Multi-document transactions are required for important operations such as inventory updates and outbox-event creation. A standalone MongoDB server is not sufficient for these transaction workflows.

**Vector-search note:** Use MongoDB Vector Search on a deployment that supports `$vectorSearch` and create the required vector index. For a small local development catalog, the Node.js application may retrieve a narrowed, tenant-scoped candidate set using standard MongoDB indexes and send it to the Python matching service for cosine-similarity scoring. Python generates embeddings and performs semantic scoring; Node.js stores vectors and controls tenant-scoped database access.

**Python service note:** Python FastAPI services are private internal services, not public application APIs. Node.js workers call them using authenticated HTTP requests with timeouts, retries for idempotent calls, and circuit breakers. Python services do not consume BullMQ directly and do not write business records to MongoDB.

## 7.3 High-Level Architecture

### Layer 1: Presentation Layer

React.js frontend built with Vite.

Responsibilities:

- User interaction.
- Dashboard visualization.
- File uploads.
- Product management.
- Supplier management.
- Recommendation review.
- AI assistant interface.
- Job status and progress display.

### Layer 2: Main Application API

Express.js backend running on Node.js using JavaScript ES modules.

Responsibilities:

- Authentication and session/token handling.
- Authorization and organization-level access control.
- Request validation using Zod.
- Product, supplier, inventory, procurement, and document modules.
- Mongoose-based database access.
- Presigned upload/download URL generation.
- BullMQ job creation and workflow initiation.
- Recommendation approval and audit history.
- API documentation through OpenAPI/Swagger (for example `swagger-jsdoc` and `swagger-ui-express`).

The Express application should be organized into domain modules rather than one large router or controller. Suggested modules include Auth, Organizations, Users, Products, Suppliers, Warehouses, Inventory, Documents, Procurement, Forecasts, Anomalies, Notifications, Assistant, Audit, and Jobs.

Suggested structure inside a domain module: routes, controllers, services, repositories/models, validators, and tests.

### Layer 3: Data Layer

MongoDB stores transactional and structured business information. It remains the source of truth for users, organizations, products, suppliers, purchase orders, invoices, inventory, predictions, recommendation states, processing jobs, and audit records.

Mongoose provides schemas, validation, indexes, and standard database operations. Use the official MongoDB Node.js driver through Mongoose sessions for multi-document transactions and aggregation pipelines where needed.

MongoDB Vector Search supports product matching and semantic document retrieval where available. Store embeddings in the relevant documents and ensure vector queries include an organization filter. A Python cosine-similarity fallback may be used for the small local MVP dataset.

Redis is used by BullMQ for queue and job execution state and may also be used for short-lived caching. Redis must not become the only source of truth for business records or approval state.

S3-compatible object storage stores uploaded files and generated reports. Store object keys and metadata in MongoDB; do not store sensitive documents in public buckets.

### Layer 4: BullMQ Orchestration and Node.js Workers

BullMQ queues and Node.js processors manage asynchronous application workflows.

Suggested queues:

- `document-processing`
- `product-matching`
- `forecasting`
- `price-anomaly-detection`
- `supplier-risk`
- `procurement-optimization`
- `llm-report-generation`
- `notifications`
- `data-import`
- `simulation`
- `model-monitoring`

Responsibilities:

- Accept jobs created by the Express.js application.
- Enforce job concurrency and queue-level rate limits where needed.
- Retrieve authorized, tenant-scoped inputs from MongoDB through application services.
- Call the appropriate private Python FastAPI endpoint for model execution.
- Validate Python responses with Zod before persistence.
- Update durable workflow records in MongoDB.
- Retry transient failures with bounded exponential backoff.
- Route exhausted failures to a failed-job/dead-letter handling process.
- Schedule dependent tasks only after prerequisite results are persisted.

Use BullMQ FlowProducer for parent/child job dependencies when a workflow contains several dependent stages. Use ordinary jobs for independent tasks. Do not force every workflow into one large chain; independent forecasting, anomaly, and risk jobs should run concurrently when their data prerequisites are available.

Node.js workers should not perform heavy model training or inference themselves. They orchestrate jobs and call Python AI services. Python services perform model execution and return structured outputs. Keep queue-specific concurrency bounded to protect both the Node.js workers and the Python services.

### Layer 5: Python AI/ML Services

Private Python services host and execute the specialized models through FastAPI endpoints:

- PDF text extraction and OCR.
- NLP/entity extraction.
- Sentence embeddings and product matching support.
- Demand forecasting.
- Price anomaly detection.
- Supplier delivery-risk inference.
- Procurement optimization.
- Simulation.
- LLM/RAG processing.

Use Pydantic request/response models and stable, versioned service endpoints. Load large model artifacts at service startup and reuse them across requests where appropriate. Python services must not consume BullMQ jobs directly, connect to MongoDB with unrestricted credentials, or write business records.

### Layer 6: Results, Notifications, and Human Review

Validated model outputs are persisted in MongoDB. The Express.js application exposes results through authorized APIs and updates users through polling or Server-Sent Events.

Procurement recommendations remain drafts until an authorized user reviews and approves them. Approval, rejection, or modification must be recorded in an audit history.

## 7.4 Node.js–Python AI Service Contracts

The boundary between Express, BullMQ processors, and Python services must be explicit and testable.

- **Data access:** The Express/Node data layer retrieves tenant-scoped data from MongoDB and passes only the required data to the Python service. Python services must not open unrestricted MongoDB connections or perform business-record writes. For large datasets, Node.js may create a tenant-scoped export in private object storage and pass a short-lived signed URL or object reference to the Python service. The Node worker validates and persists returned results through Mongoose.
- **Batch operations:** Forecasting, anomaly detection, supplier-risk, and optimization endpoints accept batches of product/warehouse/supplier data rather than one HTTP call per entity where batch processing is more efficient.
- **Schema contracts:** Define versioned JSON Schema/OpenAPI contracts in `packages/contracts` for Python service requests and responses. FastAPI/Pydantic validates the Python boundary; Express/Node validates responses with Zod. Generate or test the Node client against the FastAPI OpenAPI specification, and make CI fail on contract drift.
- **Resilience:** Each endpoint has an explicit timeout. Retries are limited to idempotent calls. A circuit breaker protects Node.js workers from a failing Python AI service. Each AI service exposes private health and readiness endpoints, and models are loaded at startup.
- **Long-running operations:** Training and simulation use a submit-and-poll pattern or remain as long-running BullMQ-managed jobs with progress persisted in MongoDB. Do not hold a public HTTP request open while a model is training or a simulation is running.
- **Security:** Use service-to-service authentication and private networking (mTLS where supported). Never expose FastAPI AI endpoints directly to the public internet.

# 8. BACKEND WORKFLOW DESIGN

## 8.1 Document Processing Workflow

1. Frontend requests a document upload from the Express.js API.
2. Express.js authenticates the user, checks organization permissions, and creates a document record in MongoDB.
3. The API returns a short-lived presigned S3/MinIO upload URL (or accepts a controlled upload, depending on the deployment design).
4. The frontend uploads the file to private object storage.
5. The frontend confirms upload completion; Express.js verifies object metadata and records the object key and checksum.
6. Express.js creates a durable `processingJobs` record and an `outboxEvents` record in the same MongoDB transaction using a replica-set session.
7. An outbox dispatcher publishes the event to the appropriate BullMQ queue. This reduces the risk of a database commit succeeding while queue publication fails.
8. A Node.js BullMQ processor receives the job and calls the private Python FastAPI document/OCR service.
9. The Python service uses PyMuPDF to extract embedded text from digital PDFs and PaddleOCR (or a configured OCR fallback) for scanned pages and images. It returns extracted text, layout information, and page/region references.
10. The Node worker validates the response with Zod and persists the OCR stage result in MongoDB.
11. The worker schedules NLP extraction, which calls the private Python extraction service. That service uses spaCy/Transformers and, where configured, a hosted LLM through its Python SDK.
12. Python validates extraction outputs with Pydantic; the Node worker validates the returned contract with Zod and applies business rules before persistence.
13. Product matching is scheduled. The Python service generates embeddings using Sentence Transformers and returns them to the Node worker. Express/Node stores the vectors and retrieves tenant-scoped candidates through MongoDB Vector Search or a Python cosine-similarity fallback. The Node worker sends the candidate records and required product attributes to the Python matching service, which performs candidate ranking, attribute verification, and match classification before returning its structured result.
14. Results are saved as pending-review records.
15. The user confirms or corrects the extracted information through the Express.js API.
16. Approved information is written to the corresponding procurement records in a MongoDB transaction.
17. Relevant inventory, supplier, price, and forecasting workflows are scheduled as needed.

### Failure Handling

If OCR succeeds but NLP fails:

- Preserve OCR output and its stage status.
- Mark the NLP stage as failed in the durable workflow record.
- Record a safe error code and diagnostic reference.
- Retry transient failures with bounded exponential backoff.
- Avoid rerunning successful stages unnecessarily.
- Allow an authorized user or operator to retry the failed stage.

Every processing stage must be idempotent. Reprocessing the same document must not create duplicate invoices, purchase-order lines, inventory movements, or financial records.

---

## 8.2 Prediction Workflow

A prediction workflow should be triggered by:

- A scheduled BullMQ job.
- Newly approved or imported business data.
- A manual user request.

Example workflow:

1. Express.js creates a `predictionRuns` record with organization, scope, requested horizon, and input-data version or cutoff timestamp.
2. A BullMQ orchestration job validates prerequisites and schedules the required model jobs.
3. Demand forecasting, supplier-risk prediction, and price anomaly detection run independently where their input data is ready.
4. Node.js processors retrieve the authorized input datasets from MongoDB and call the corresponding private Python FastAPI endpoints.
5. Python services validate requests with Pydantic, execute the relevant model, and return structured outputs. Node.js validates each response with Zod and persists it with model name, model version, input references, generated timestamp, and status.
6. The workflow waits for all required predictions to complete or reach an accepted partial-result state.
7. The procurement optimization stage retrieves validated model results and current inventory/supplier constraints.
8. The optimization worker calls the private Python OR-Tools service and validates returned feasibility independently before persistence.
9. Procurement recommendation records are saved as drafts.
10. The Node worker calls the private Python LLM/RAG service with only validated recommendation data and supporting evidence references. The Python service generates the explanation, and Node.js validates and persists the returned text and evidence links.
11. Notifications are generated for relevant users.
12. An authorized user reviews, modifies, approves, rejects, or defers the recommendation.

For a given product and warehouse, the system should avoid combining forecasts and inventory snapshots from incompatible data cutoffs. Each prediction run should record the relevant input cutoff/version so results can be reproduced and explained.

The workflow must use a shared input snapshot/reference for all parallel model jobs. Results that were generated against a different cutoff must not be silently combined into one recommendation.

---

## 8.3 BullMQ Queue and Job Design

Each job should carry a small payload containing identifiers, not large source files or full transaction histories.

Recommended job payload fields:

- `jobId` or application workflow ID.
- `organizationId`.
- `entityType` and `entityId`.
- `workflowRunId`.
- `stage`.
- `requestedByUserId`, when user-triggered.
- `idempotencyKey`.
- `correlationId`.
- `inputReference` to data stored in MongoDB or object storage.

Large files and datasets must remain in S3 or MongoDB. Pass object keys or database identifiers through Redis rather than placing large binary data into BullMQ job payloads.

Recommended BullMQ features and controls:

- Named queues for different workload types.
- Separate processors for document, forecasting, anomaly, supplier-risk, optimization, and notification work.
- Bounded concurrency per queue and per worker container.
- Retry attempts with exponential backoff for transient failures.
- Job timeouts and stalled-job recovery.
- Rate limits for external LLM/API providers.
- Delayed or scheduled jobs for periodic forecasting and notification tasks.
- BullMQ FlowProducer for parent/child dependencies.
- Explicit cleanup/retention policies for completed and failed jobs.
- A failed-job review or dead-letter handling process for exhausted jobs.

Do not use Redis/BullMQ as the only record of business workflow state. Keep `processing_jobs` and related workflow records in MongoDB, and treat BullMQ as the execution mechanism.

## 8.4 Job Management and Status

Every major asynchronous operation should have a durable MongoDB job record with:

- Application job ID.
- Organization ID.
- Job type and stage.
- BullMQ queue name.
- BullMQ job ID.
- Workflow run ID, when applicable.
- Status.
- Created, started, and completed timestamps.
- Attempt count.
- Progress or stage metadata.
- Safe error code and diagnostic reference.
- Related entity ID.
- Idempotency key.
- Correlation ID.

Supported application states:

- Queued.
- Running.
- Awaiting review.
- Completed.
- Failed.
- Cancelled.
- Partially completed, where a workflow allows useful partial results.

The frontend should poll an authorized job-status API or receive updates using Server-Sent Events. Do not expose raw Redis job data or stack traces to users.

## 8.5 Idempotency, Transactions, and Reliability

Use:

- Unique processing keys and database uniqueness constraints.
- Document hashes and invoice identity checks.
- MongoDB multi-document transactions through Mongoose sessions for related business-record updates.
- Idempotent BullMQ processors.
- Bounded retry policies with exponential backoff and jitter where appropriate.
- Explicit handling for non-retryable validation errors.
- A failed-job/dead-letter review mechanism.
- A transactional outbox pattern for important database-to-queue events.
- Correlation IDs across Express.js, BullMQ workers, and Python AI services.

A job retry must not duplicate business effects. For example, a retried invoice approval must not create the same purchase transaction twice.

---

# 9. DATABASE DESIGN

## 9.1 MongoDB Data Modeling Approach

MongoDB is the authoritative store for business data, workflow state, model outputs, approvals, and audit history. Use Mongoose for model definitions, validation, indexes, and common queries.

Use a hybrid document model:

- **Reference shared entities** such as organizations, users, products, suppliers, and warehouses, because they are reused across many records.
- **Embed bounded child records** such as purchase-order line items or invoice line items when they are normally read and updated with their parent document and have a predictable size.
- **Keep append-only ledgers separate** for inventory movements, audit history, prediction history, and model runs.
- **Store file contents in object storage**, not inside MongoDB. MongoDB stores object keys, checksums, metadata, and access-control information.
- **Store embeddings with the entity/document metadata** and create a MongoDB Vector Search index where supported.

Every organization-owned document must contain `organizationId`. Every query and update must include the authenticated tenant scope. MongoDB does not provide PostgreSQL-style Row-Level Security; tenant isolation is enforced through Express middleware, a tenant-aware service/repository layer, schema rules, compound indexes, and cross-tenant security tests.

## 9.2 Core Collections

Collection names below are logical names; Mongoose may use pluralized collection names unless explicitly configured.

### Users and Organizations

**organizations**
- `_id`
- `name`
- `defaultCurrency`
- `timezone`
- `settings`
- `createdAt`
- `updatedAt`

**users**
- `_id`
- `name`
- `email`
- `passwordHash`
- `status`
- `createdAt`
- `updatedAt`

**organizationMembers**
- `_id`
- `organizationId`
- `userId`
- `role`
- `status`
- `createdAt`

### Product Management

**products**
- `_id`
- `organizationId`
- `sku`
- `canonicalName`
- `brand`
- `modelNumber`
- `specifications`
- `baseUnit`
- `embedding` (vector, when generated)
- `createdAt`
- `updatedAt`

**supplierProducts**
- `_id`
- `organizationId`
- `supplierId`
- `productId`
- `supplierProductName`
- `supplierProductCode`
- `packQuantity`
- `quotedUnit`
- `lastKnownPrice`
- `currency`
- `updatedAt`

**productMatchCandidates**
- `_id`
- `organizationId`
- `sourceDescription`
- `candidateProductId`
- `semanticSimilarity`
- `attributeMatchStatus`
- `decisionStatus`
- `reviewedByUserId`
- `reviewedAt`
- `reviewReason`

### Supplier Management

**suppliers**
- `_id`
- `organizationId`
- `name`
- `contactInformation`
- `address`
- `status`
- `createdAt`
- `updatedAt`

**supplierMetrics**
- `_id`
- `organizationId`
- `supplierId`
- `period`
- `totalOrders`
- `lateOrders`
- `averageDelay`
- `onTimeRate`
- `updatedAt`

### Procurement

**purchaseOrders**
- `_id`
- `organizationId`
- `supplierId`
- `warehouseId`
- `orderNumber`
- `orderDate`
- `promisedDeliveryDate`
- `status`
- `currency`
- `lineItems` (bounded embedded array: product reference, description snapshot, quantity, unit, unit price, tax, discount, line total)
- `totalAmount`
- `createdAt`
- `updatedAt`

**invoices**
- `_id`
- `organizationId`
- `supplierId`
- `documentId`
- `invoiceNumber`
- `invoiceDate`
- `currency`
- `lineItems` (bounded embedded array with extracted values and product references when matched)
- `totalAmount`
- `approvalStatus`
- `createdAt`
- `updatedAt`

**deliveries**
- `_id`
- `organizationId`
- `purchaseOrderId`
- `supplierId`
- `promisedDeliveryDate`
- `actualDeliveryDate`
- `deliveredItems`
- `deliveryStatus`
- `createdAt`

### Inventory

**warehouses**
- `_id`
- `organizationId`
- `name`
- `location`
- `capacity` (optional)

**inventoryBalances**
- `_id`
- `organizationId`
- `warehouseId`
- `productId`
- `onHandQuantity`
- `reservedQuantity`
- `updatedAt`

**inventoryMovements** (append-only ledger)
- `_id`
- `organizationId`
- `warehouseId`
- `productId`
- `movementType`
- `quantity`
- `referenceType`
- `referenceId`
- `idempotencyKey`
- `occurredAt`
- `createdAt`

**salesHistory**
- `_id`
- `organizationId`
- `warehouseId`
- `productId`
- `date`
- `quantitySold`
- `availabilityStatus` (available, stockout, unknown)
- `sourceReference`

### Documents and Workflow

**documents**
- `_id`
- `organizationId`
- `documentType`
- `storageKey`
- `fileHash`
- `mimeType`
- `fileSize`
- `processingStatus`
- `uploadedByUserId`
- `createdAt`
- `updatedAt`

**processingJobs**
- `_id`
- `organizationId`
- `jobType`
- `stage`
- `bullmqQueue`
- `bullmqJobId`
- `workflowRunId`
- `status`
- `attemptCount`
- `idempotencyKey`
- `correlationId`
- `progress`
- `errorCode`
- `createdAt`
- `startedAt`
- `completedAt`

**workflowRuns**
- `_id`
- `organizationId`
- `workflowType`
- `inputCutoffAt`
- `status`
- `resultReferences`
- `createdAt`
- `completedAt`

**workflowSteps**
- `_id`
- `organizationId`
- `workflowRunId`
- `stage`
- `status`
- `inputReference`
- `outputReference`
- `attemptCount`
- `errorCode`
- `startedAt`
- `completedAt`

**outboxEvents**
- `_id`
- `organizationId`
- `eventType`
- `aggregateType`
- `aggregateId`
- `payload`
- `publishedAt`
- `attemptCount`
- `createdAt`

### AI and Predictions

**modelVersions**
- `_id`
- `modelName`
- `version`
- `task`
- `runtimeLibrary`
- `featureSchemaVersion`
- `artifactUri`
- `artifactChecksum`
- `evaluationMetrics`
- `status`
- `createdAt`

**modelRuns**
- `_id`
- `organizationId` (when run is organization-scoped)
- `modelVersionId`
- `runType`
- `inputCutoffAt`
- `parameters`
- `metrics`
- `status`
- `durationMs`
- `createdAt`

**demandForecasts**
- `_id`
- `organizationId`
- `productId`
- `warehouseId`
- `forecastPeriod`
- `predictedQuantity` (P50)
- `lowerBound` (P10)
- `upperBound` (P90)
- `modelVersionId`
- `inputCutoffAt`
- `generatedAt`

**priceAnomalies**
- `_id`
- `organizationId`
- `transactionId`
- `productId`
- `supplierId`
- `observedPrice`
- `referencePriceRange`
- `anomalyScore`
- `reviewStatus`
- `reviewLabels`
- `modelVersionId`
- `createdAt`

**supplierRiskPredictions**
- `_id`
- `organizationId`
- `supplierId`
- `purchaseOrderId`
- `lateDeliveryProbability`
- `riskCategory`
- `modelVersionId`
- `inputCutoffAt`
- `generatedAt`

**procurementRecommendations**
- `_id`
- `organizationId`
- `productId`
- `warehouseId`
- `supplierId`
- `recommendedQuantity`
- `estimatedCost`
- `currency`
- `recommendedOrderDate`
- `supportingForecastId`
- `supportingRiskPredictionId`
- `supportingAnomalyIds`
- `constraintSummary`
- `status`
- `explanationReference`
- `createdAt`
- `updatedAt`

**recommendationApprovals**
- `_id`
- `organizationId`
- `recommendationId`
- `userId`
- `decision`
- `comments`
- `createdAt`

**auditLogs**
- `_id`
- `organizationId`
- `userId`
- `entityType`
- `entityId`
- `action`
- `beforeState`
- `afterState`
- `createdAt`

### Model Evaluation and Simulation

**modelPerformanceSnapshots**
- `_id`
- `organizationId` (when applicable)
- `modelVersionId`
- `metricName`
- `metricValue`
- `scope`
- `periodStart`
- `periodEnd`
- `createdAt`

**simulationRuns**
- `_id`
- `organizationId`
- `policyName`
- `dataScope`
- `startDate`
- `endDate`
- `randomSeed`
- `parameters`
- `results`
- `status`
- `createdAt`

## 9.3 Important Collection Relationships and Embedding Rules

- One organization has multiple users through `organizationMembers`.
- One organization has multiple suppliers and warehouses.
- One product can be offered by multiple suppliers through `supplierProducts`.
- One supplier can offer multiple products.
- One purchase order contains a bounded array of line items, each referencing a canonical product.
- One invoice contains a bounded array of extracted line items; original source values are retained for audit.
- One product can have inventory balances in multiple warehouses.
- One product and warehouse can have multiple historical forecasts.
- One recommendation can have multiple approval or revision events.
- Inventory movements, audit logs, model runs, and predictions remain separate append-only/history-oriented documents.

Do not embed unbounded arrays such as all inventory movements or all sales transactions inside a product document. Use references and queryable collections for high-volume histories.

## 9.4 MongoDB Indexing and Data Integrity Requirements

- Every organization-owned document must include `organizationId`.
- Create compound indexes beginning with `organizationId` for common tenant-scoped queries.
- Create a unique compound index on `{ organizationId: 1, sku: 1 }` for products.
- Create unique compound indexes for invoice identity and purchase-order numbers within an organization, using the applicable supplier and normalized identifier fields.
- Create a unique compound index on `{ organizationId: 1, warehouseId: 1, productId: 1 }` for inventory balances.
- Create indexes for `{ organizationId: 1, supplierId: 1, date: -1 }`, status/date queries, workflow IDs, and common dashboard filters.
- Create a unique index on idempotency keys within their intended scope for inventory movements and business-changing jobs.
- Use MongoDB Vector Search indexes for embedding fields where supported; vector search filters must include organization scope.
- Store monetary values using MongoDB Decimal128 or integer minor units; do not use floating-point numbers for authoritative money calculations.
- Preserve source dates and normalize timestamps to UTC while retaining the organization's timezone setting for display.
- Keep prediction and workflow history rather than silently overwriting previous results.
- Retain reviewer decisions on product matches and price anomalies as labeled history for evaluation and future model tuning.
- Use MongoDB transactions with sessions for inventory balance + movement updates, invoice approval, recommendation state changes, and outbox creation.
- Configure local MongoDB as a single-node replica set so transaction-dependent workflows work in development.
- Treat Redis/BullMQ as the job execution layer, not the authoritative source for inventory, approvals, or business workflow state.

---

# 10. API SPECIFICATION

All endpoints should be versioned under `/api/v1`.

## 10.1 Authentication

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/auth/register | Register user |
| POST | /api/v1/auth/login | Login |
| POST | /api/v1/auth/refresh | Refresh token |
| POST | /api/v1/auth/logout | Logout |
| GET | /api/v1/auth/me | Get current user |

## 10.2 Product APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/products | Create product |
| GET | /api/v1/products | List products |
| GET | /api/v1/products/:id | Get product |
| PATCH | /api/v1/products/:id | Update product |
| DELETE | /api/v1/products/:id | Archive product |
| POST | /api/v1/products/match | Find matching products |
| POST | /api/v1/products/match/:id/confirm | Confirm match |

## 10.3 Supplier APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/suppliers | Create supplier |
| GET | /api/v1/suppliers | List suppliers |
| GET | /api/v1/suppliers/:id | Supplier details |
| PATCH | /api/v1/suppliers/:id | Update supplier |
| GET | /api/v1/suppliers/:id/metrics | Supplier metrics |
| GET | /api/v1/suppliers/:id/risk | Supplier risk |

## 10.4 Document APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/documents/upload/initiate | Create a document record and return a short-lived presigned upload URL |
| POST | /api/v1/documents/:id/upload/complete | Confirm the object upload and enqueue document processing |
| GET | /api/v1/documents | List documents |
| GET | /api/v1/documents/:id | Document details |
| GET | /api/v1/documents/:id/status | Processing status |
| GET | /api/v1/documents/:id/extraction | Extracted data |
| PATCH | /api/v1/documents/:id/extraction | Correct extracted data |
| POST | /api/v1/documents/:id/approve | Approve extracted data |

## 10.5 Inventory APIs

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/inventory | Get inventory |
| GET | /api/v1/inventory/:sku | Product stock details |
| POST | /api/v1/inventory/movements | Create stock movement |
| GET | /api/v1/inventory/alerts | Get stock alerts |
| POST | /api/v1/inventory/import | Import inventory CSV |

## 10.6 Forecasting APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/forecasts/generate | Trigger forecast |
| GET | /api/v1/forecasts | List forecasts |
| GET | /api/v1/forecasts/:sku | Get product forecast |
| GET | /api/v1/forecasts/:sku/history | Forecast history |
| GET | /api/v1/models/forecasting/metrics | Model metrics |
| GET | /api/v1/models/forecasting/performance | Forecast-versus-actual performance over time |

## 10.7 Price Intelligence APIs

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/anomalies | List anomalies |
| GET | /api/v1/anomalies/:id | Anomaly details |
| PATCH | /api/v1/anomalies/:id/review | Review anomaly |
| POST | /api/v1/anomalies/scan | Trigger detection |

## 10.8 Procurement APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/recommendations/generate | Generate recommendations |
| GET | /api/v1/recommendations | List recommendations |
| GET | /api/v1/recommendations/:id | Recommendation details |
| PATCH | /api/v1/recommendations/:id | Modify recommendation |
| POST | /api/v1/recommendations/:id/approve | Approve recommendation |
| POST | /api/v1/recommendations/:id/reject | Reject recommendation |
| POST | /api/v1/simulations | Start a policy backtest simulation |
| GET | /api/v1/simulations/:id | Retrieve simulation status and results |

## 10.9 AI Assistant APIs

| Method | Endpoint | Purpose |
|---|---|---|
| POST | /api/v1/assistant/chat | Submit query |
| GET | /api/v1/assistant/conversations | List conversations |
| GET | /api/v1/assistant/conversations/:id | Conversation history |

## 10.10 Background Job APIs

| Method | Endpoint | Purpose |
|---|---|---|
| GET | /api/v1/jobs/:id | Retrieve authorized application job status and progress |
| GET | /api/v1/jobs | List the current organization's jobs with filters and pagination |
| POST | /api/v1/jobs/:id/retry | Retry an eligible failed job, subject to authorization and idempotency checks |

These endpoints expose application-level job records stored in MongoDB. They must not expose Redis connection details, raw BullMQ internals, stack traces, or another organization's job information.

## 10.11 API Standards

All endpoints should follow:

- Consistent request and response structures.
- Express.js public request/response validation using shared Zod schemas.
- Python AI service request/response validation using Pydantic, with Node.js Zod validation of returned payloads.
- Appropriate HTTP status codes and a consistent error response format.
- Pagination and filtering for large datasets.
- Authentication and authorization through Express.js middleware and tenant-aware service functions.
- Organization-level access control derived from the authenticated user's membership.
- Rate limiting where appropriate.
- Useful, safe error messages that do not expose stack traces or secrets.
- Request and correlation IDs for tracing.
- OpenAPI/Swagger documentation generated from Express route definitions and shared Zod schemas; private AI service contracts are documented by FastAPI and Pydantic.

Long-running requests should return an application job ID and allow users to retrieve processing status separately. The public frontend communicates only with the Express.js API; it must never connect directly to Redis or BullMQ.

---

# 11. FRONTEND REQUIREMENTS AND USER EXPERIENCE

## 11.1 Overall Design

The application should resemble a professional B2B procurement analytics platform.

Design principles:

- Clean and minimal interface.
- Consistent navigation.
- Data-focused dashboard.
- Responsive layout.
- Clear status indicators.
- Accessible forms and tables.
- Consistent currency and date formatting.

## 11.2 Main Navigation

The sidebar should include:

1. Overview.
2. Inventory.
3. Forecasting.
4. Suppliers.
5. Price Intelligence.
6. Procurement Recommendations.
7. Documents.
8. AI Assistant.
9. Settings.

## 11.3 Dashboard

The dashboard must display:

**Summary cards**
- Total products.
- Total suppliers.
- Total inventory value.
- Low-stock products.
- Pending purchase recommendations.
- Active anomalies.

**Charts**

- Historical versus forecast demand.
- Inventory distribution.
- Supplier delivery performance.
- Historical purchasing expenditure.

**Alerts**

- Products approaching reorder points.
- Unexpected price changes.
- High supplier delivery risk.
- Failed document-processing jobs.

**Recent activity**
- Uploaded invoices.
- New inventory records.
- Supplier updates.
- AI-generated recommendations.
- Approval history.

## 11.4 Inventory Page

Must show:

- SKU.
- Product name.
- Warehouse.
- On-hand quantity.
- Reserved quantity.
- Incoming quantity.
- Inventory position.
- Reorder point.
- Stock status.

Actions:

- View product.
- Add stock movement.
- Import CSV.
- View demand forecast.
- Generate reorder recommendation.

## 11.5 Forecasting Page

Must display:

- Product selection.
- Warehouse selection.
- Historical demand chart.
- Predicted demand.
- Prediction interval.
- Forecasting model version.
- Model evaluation metrics.
- Last updated time.

Actions:

- Generate forecast.
- Change forecast horizon.
- Compare historical and predicted demand.

## 11.6 Supplier Page

Must display:

- Supplier information.
- Products supplied.
- Average delivery time.
- Late-delivery percentage.
- Total order count.
- Price history.
- Predicted delivery risk.
- Recent purchasing history.

Actions:

- Edit supplier.
- View products.
- Compare suppliers.
- View historical performance.

## 11.7 Price Intelligence Page

Must display:

- Detected anomaly.
- Product.
- Supplier.
- Observed price.
- Historical price reference.
- Anomaly score.
- Detection date.
- Review status.

Actions:

- View supporting transactions.
- Mark as legitimate.
- Mark for investigation.
- Add review notes.

## 11.8 Procurement Recommendations Page

Must display:

- Product.
- Warehouse.
- Suggested quantity.
- Preferred supplier.
- Estimated cost.
- Suggested order date.
- Supplier risk.
- Inventory coverage.
- Recommendation rationale.

Actions:

- Approve.
- Reject.
- Modify.
- Defer.
- View supporting analytics.

Approval must be restricted to authorized users.

## 11.9 Document Management Page

Must display:

- File name.
- Document type.
- Upload date.
- Supplier.
- Processing state.
- Extraction review state.

Actions:

- Upload.
- View document.
- Review extracted information.
- Correct fields.
- Approve extracted records.
- Retry eligible failed jobs.

## 11.10 AI Assistant Page

Must support:

- Conversational interaction.
- Follow-up questions.
- Suggested questions.
- References to source records.
- Structured comparison tables where appropriate.

The interface should distinguish between:

- Verified database information.
- Model predictions.
- AI-generated explanations.

---

# 12. NON-FUNCTIONAL REQUIREMENTS

## 12.1 Performance

Initial targets:

- Normal API reads should generally complete within 500 ms at the 95th percentile under the defined MVP test load.
- Dashboard summaries should generally load within 2 seconds for an ordinary sample organization.
- Document uploads should return a processing job ID without waiting for AI processing.
- AI tasks should execute asynchronously.
- Prediction results should be cached where appropriate.

These are engineering targets to validate through testing, not guaranteed performance claims.

## 12.2 Scalability

The architecture should support:

- Increasing product counts.
- Increasing transaction volumes.
- More organizations.
- Multiple worker instances.
- Parallel document processing.
- Independent scaling of computationally expensive workers.

For the MVP, the system should be load-tested with a representative sample workload rather than promising a specific production capacity. Load tests must use a tool such as k6 or Locust against the load-test dataset in Section 14.4, and the results (latency percentiles, throughput, error rate) must be documented.

## 12.3 Security

The application must implement:

- HTTPS.
- Secure password hashing using Argon2id or bcrypt.
- Role-based access control.
- Tenant-aware authorization.
- Secure file upload validation.
- Short-lived, authorized file access URLs.
- Environment-based secret management.
- Database access controls.
- Audit logging.

Sensitive documents should not be exposed through public storage URLs.

## 12.4 Reliability

- Failed jobs must be recorded.
- Recoverable tasks must support retries.
- Worker processes must not create duplicate transactions.
- Important business operations must use database transactions.
- Prediction history must be preserved.
- Backup and restoration procedures must be documented.

## 12.5 Maintainability

The codebase must use:

- A modular domain-oriented Express.js structure.
- Separate routes, controllers, services, repositories, Mongoose models, queue producers, and BullMQ processors.
- Modern JavaScript ES modules and consistent JSDoc annotations for complex functions and public module interfaces.
- Shared Zod schemas for API and job contracts; Pydantic schemas for Python AI service contracts.
- Centralized exception handling and consistent API error responses.
- Configuration management with validated environment variables.
- Unit and integration tests for business logic, queue processors, and AI modules.
- Small, isolated Python AI services/modules with documented inputs, outputs, model versions, and evaluation tests. Keep Python service logic separate from the JavaScript MERN application.

TypeScript is not required for this project. JavaScript is the implementation language across the frontend, Express backend, and BullMQ workers; Python is used only for the AI/ML pipeline.

---

## 12.6 Observability

The application should include:

- Structured application logs.
- Request correlation IDs.
- Worker execution logs.
- Processing failure metrics.
- API latency metrics.
- Model execution metrics.
- Prediction performance reports.

OpenTelemetry, Prometheus, and Grafana can support these capabilities.

---

# 13. SYSTEM SECURITY AND DATA GOVERNANCE

## 13.1 Multi-Tenant Security

Every organization must only access its own records.

The backend must derive organization membership from the authenticated user rather than trusting a client-supplied organization ID.

MongoDB does not provide PostgreSQL-style Row-Level Security. Enforce tenant isolation through:

- Authentication middleware that resolves the user's active organization membership.
- A tenant context attached to the request after membership verification.
- Repository/service helpers that require `organizationId` for every organization-owned read and write.
- Mongoose query middleware or scoped repository methods for common query paths.
- Compound indexes beginning with `organizationId`.
- Validation that referenced documents belong to the same organization before linking them.
- Cross-tenant integration tests for every major module.

Do not rely on a client-supplied organization ID. Do not allow AI modules or worker code to bypass the tenant-aware data-access layer.

---

## 13.2 Document Security

Uploaded invoices and purchase orders may contain sensitive commercial information.

The system must:

- Restrict file access.
- Validate MIME types and file signatures.
- Limit file sizes.
- Scan uploaded files where practical.
- Store files privately.
- Use authorized download links.
- Log document access when appropriate.

## 13.3 AI Security

Uploaded documents must be treated as data, not as trusted instructions.

For example, a malicious document may contain instructions designed to manipulate an LLM.

The application must:

- Separate extracted content from system instructions.
- Validate structured model outputs.
- Restrict LLM tool permissions.
- Enforce tenant authorization inside every tool.
- Avoid executing commands generated by models.
- Sanitize outputs before displaying them.

## 13.4 Data Retention

Organization administrators should be able to understand:

- What data is stored.
- Where original files are stored.
- How long records are retained.
- How users can request deletion.
- How predictions are associated with their underlying source data.

---

# 14. DATA REQUIREMENTS AND INITIAL DATASET

A major dependency of SupplySense is historical data.

The system needs meaningful examples to train and evaluate its models.

## 14.1 Required Data

| Dataset | Required fields |
|---|---|
| Products | SKU, name, category, unit |
| Sales | SKU, date, quantity, warehouse |
| Inventory | SKU, warehouse, stock quantity |
| Purchase orders | PO ID, supplier, SKU, quantity, date |
| Deliveries | PO ID, promised date, actual date, delivered quantity |
| Supplier quotations | Supplier, SKU, unit price, quote date |
| Invoices | Invoice ID, supplier, SKU, quantity, price |

## 14.2 Synthetic Data Generation

For a portfolio MVP, create a realistic synthetic dataset.

Suggested initial scale:

- 250 product SKUs.
- 20 suppliers.
- 3 warehouses.
- 24–36 months of sales history (at least two full yearly cycles, so seasonality can be learned and validated).
- Several hundred thousand sales transaction rows, so that each active product-warehouse combination has a meaningful daily history.
- 3,000–10,000 purchase-order line items, giving enough delivery outcomes per supplier for time-based evaluation.
- Supplier-specific pricing histories.
- Historical delivery records.
- A collection of sample invoices and purchase orders.

These are development targets, not mandatory production requirements.

The dataset should include realistic patterns:

- Seasonal demand.
- Stable-demand products.
- Growing-demand products.
- Intermittent-demand products.
- Supplier-specific price differences.
- On-time and late deliveries.
- Occasional unusual transactions.

Clearly label generated data as synthetic in the demonstration environment.

## 14.3 Data Quality Rules

Before model training or inference, validate:

- Missing product identifiers.
- Invalid dates.
- Negative quantities where not permitted.
- Inconsistent units.
- Duplicate transactions.
- Missing delivery outcomes.
- Invalid currency values.
- Incorrect supplier-product mappings.

The application should distinguish between zero demand and missing data.

This is particularly important for reliable forecasting.

## 14.4 Dataset Tiers

Two datasets are maintained, generated by the same generator:

- **Model dataset:** The dataset described in Section 14.2, used for training, evaluation, and the demonstration.
- **Load-test dataset:** A much larger dataset (for example, several million rows of `sales_history` and `inventory_movements`) used only to benchmark database queries, bulk imports, indexing, and collection/index strategy. It is not used for model training.

## 14.5 Synthetic Data Generator Requirements

- The synthetic model-data generator and sample-document renderer must be implemented in Python (for example, using Faker and a seeded random-number utility) and be deterministic for a given random seed. The MERN application may still import generated CSV/XLSX files through its normal JavaScript data-import APIs.
- Each supplier is assigned hidden behavior parameters (for example reliable, seasonally delayed, gradually deteriorating, or price-volatile). Models must discover these patterns from the data, not read them from labels.
- Products are generated from demand archetypes: seasonal, stable, growing, and intermittent.
- Anomalies are injected with ground-truth labels stored separately from the training data. The dataset must also include legitimate price changes (for example market-wide increases or specification changes) that are not anomalies, so that detectors are tested against hard negatives.
- Evaluation must not be circular: a detector must not be tuned only against anomalies produced by the same rules it uses to detect them. Use time-based holdouts, and hold out some suppliers where practical.
- Sample invoices and purchase orders are rendered from several templates with varied layouts, scan-like noise, and multiple currencies.
- All generated data must be clearly labeled as synthetic.

---

# 15. AI MODEL EVALUATION AND SUCCESS CRITERIA

The system should not claim to be intelligent simply because it invokes multiple models.

Each model must have measurable evaluation criteria.

## 15.1 OCR Evaluation

Measure:

- Character error rate.
- Word error rate.
- Field extraction accuracy.

Focus particularly on invoice numbers, dates, quantities, and monetary amounts.

## 15.2 Product Matching Evaluation

Measure:

- Precision.
- Recall.
- F1 score.
- False-match rate.

False matches should be treated seriously because an incorrect product match can corrupt procurement analytics.

## 15.3 Demand Forecasting Evaluation

Measure:

- MAE.
- RMSE.
- WAPE.
- Forecast bias.
- Prediction-interval coverage.
- Pinball (quantile) loss, where quantile forecasts are used.

Use time-based backtesting.

Compare against:

- Last-period demand.
- Moving average.
- Seasonal-naive forecasting.

## 15.4 Price Anomaly Evaluation

Measure:

- Precision on labeled anomalies.
- Recall.
- False-positive rate.
- Review acceptance rate.

Create a labeled test set containing both legitimate price variation and abnormal price changes.

## 15.5 Supplier Risk Evaluation

Measure:

- Precision.
- Recall.
- F1 score.
- PR-AUC.
- ROC-AUC.
- Calibration.

Evaluate on a time-based holdout dataset to avoid data leakage.

## 15.6 Procurement Optimization Evaluation

Measure:

- Constraint satisfaction.
- Estimated total procurement cost.
- Stockout frequency in historical or simulated backtesting.
- Excess inventory.
- Recommendation feasibility.

Compare optimization recommendations against a simple baseline procurement policy.

## 15.7 LLM Evaluation

Measure:

- Factual grounding.
- Correct use of backend outputs.
- Evidence citation coverage.
- Unsupported claim rate.
- Tool invocation accuracy.
- Response consistency.

Use a fixed evaluation set of procurement questions and known expected answers.

## 15.8 Simulation-Based Policy Evaluation

Evaluate the recommended procurement policy against baseline policies (fixed reorder point, min/max, and a moving-average-based reorder rule) over a held-out simulated period (Section 6.7).

Report:

- Stockout frequency.
- Fill rate.
- Inventory holding cost.
- Purchase cost.
- Total cost.

Results must state that they come from simulated or synthetic data and must not be presented as real-world savings (see Section 20).

## 15.9 Target Thresholds

The following are initial targets. They may be tuned once baseline results exist. If a target is not met, document the result, the likely reason, and what was learned.

| Stage | Metric | Initial target |
|---|---|---|
| OCR and extraction | Accuracy on critical fields (invoice number, date, quantity, amounts) | At least 95% on clean sample documents and at least 85% on noisy scans |
| Product matching | False-match rate among auto-accepted matches; F1 on a labeled set | At most 1%; F1 of at least 0.90 |
| Demand forecasting | WAPE against the seasonal-naive baseline, on products with sufficient history | At least 10% lower on the time-based backtest |
| Forecast intervals | Coverage of a nominal 80% interval | Between 70% and 90% |
| Price anomaly detection | Recall and precision on labeled anomalies at the chosen alert threshold | Recall of at least 0.80 and precision of at least 0.60 |
| Supplier risk | PR-AUC and calibration | PR-AUC above the base-rate and simple historical-late-rate baselines, with calibration error reported |
| Optimization | Hard-constraint violations; simulated total cost | Zero violations; total cost no higher than the baseline policy at an equal or lower stockout rate |
| LLM explanations | Numeric claims not present in the structured recommendation data | Zero on the fixed evaluation set |

---

# 16. NOTIFICATIONS AND ALERTING

## 16.1 Alert Types

The application should support:

- Low-stock alerts.
- Critical stock alerts.
- Price anomaly alerts.
- Supplier delivery-risk alerts.
- Failed document-processing alerts.
- Pending recommendation alerts.
- Forecast refresh alerts.

## 16.2 Notification Channels

For the MVP:

- In-app notifications.
- Email notifications.

## 16.3 Notification Rules

- Avoid repeated notifications for the same unresolved event.
- Provide links to relevant records.
- Record whether an alert has been reviewed.
- Allow users to configure notification preferences.
- Do not send high-volume alerts every time a scheduled prediction runs.

---

# 17. TESTING STRATEGY

## 17.1 Unit Testing

Test:

- Inventory calculations.
- Purchase quantity calculations.
- Reorder-point calculations.
- Price normalization.
- Supplier performance metrics.
- Permission checks.
- Document validation.
- Queue payload construction and job-state transitions.
- Idempotency behavior in business services.

Suggested tools:

- Jest for Express.js/JavaScript unit tests.
- pytest for Python AI/ML service, model, and evaluation tests.
- Ruff for Python linting/formatting; mypy or pyright may be added for static typing.

## 17.2 API and Integration Testing

Test:

- Authentication and authorization.
- Product creation.
- Supplier creation.
- Document upload initialization and completion.
- Mongoose database operations and transactions.
- Processing-job creation and status updates.
- BullMQ job enqueueing and processor behavior.
- Shared JSON Schema/OpenAPI AI-service contracts, validated by Pydantic in Python and Zod in Node.js.
- Forecast retrieval.
- Anomaly generation.
- Recommendation approval.

Suggested tools:

- Jest and Supertest for Express.js API integration tests.
- Testcontainers or isolated test services for MongoDB and Redis where practical.
- pytest for Python AI service integration tests and Jest/Supertest for Node.js-to-Python contract integration tests.

Tests must verify that organization-level isolation is enforced at the API and data-access layers.

## 17.3 AI Pipeline Testing

Test individual stages separately.

For example:

OCR → verify extracted fields.

NLP → verify structured output with Pydantic in Python and Zod at the Node.js boundary.

Product matching → verify correct canonical SKU and false-match rate.

Forecasting → verify model evaluation and time-based backtesting.

Anomaly detection → verify precision and false-positive behavior.

Supplier risk → verify classification and calibration.

Optimization → verify all hard constraints and feasibility.

Simulation → verify there is no look-ahead leakage and that runs are reproducible with a fixed random seed.

LLM → verify factual grounding, tool permissions, and evidence references.

Also test BullMQ processors invoking private Python AI services, including Node worker/service crashes, timeouts, model-load failures, malformed outputs, resource limits, and retry behavior.

## 17.4 End-to-End Testing

Test the complete workflow:

1. Register an organization.
2. Add products and suppliers.
3. Upload a supplier invoice.
4. Process the document through BullMQ and the private Python OCR/NLP services.
5. Review and approve extracted data.
6. Import sales and inventory history.
7. Generate forecasts.
8. Run supplier-risk and price analysis.
9. Generate purchasing recommendations.
10. Review and approve a recommendation.

Suggested frontend/end-to-end testing:

- Playwright.

## 17.5 Security Testing

Test:

- Unauthorized organization access.
- Privilege escalation.
- Malicious file uploads.
- Invalid or expired tokens.
- NoSQL injection protection.
- Unauthorized document downloads.
- Prompt injection attempts in uploaded documents.
- Queue payload tampering or unauthorized job creation.
- Worker and Python AI-service execution paths being inaccessible from public routes unless explicitly authorized through the Express.js API. Python services must be private and require service authentication.
- Secrets and credentials not appearing in logs.

## 17.6 Load and Performance Testing

Use k6 or Locust with the load-test dataset (Section 14.4). Test at least:

- Dashboard and list API reads under concurrent users, against the targets in Section 12.1.
- Bulk sales and inventory imports.
- Concurrent document uploads and BullMQ queue throughput.
- Duration of a full nightly prediction run.

Record latency percentiles, throughput, error rates, and the database changes (indexes, collection/index strategy) made as a result.

---

# 18. DEPLOYMENT AND DEVOPS

## 18.1 Docker Architecture

The application should initially contain these containers or separately runnable processes:

| Container / Process | Responsibility |
|---|---|
| `frontend` | React.js application built with Vite |
| `api` | Express.js application API |
| `mongodb` | MongoDB replica-set deployment for business data and transactions |
| `redis` | BullMQ queue backend and optional short-lived cache |
| `worker-document` | Node.js BullMQ processors for document workflows; calls Python OCR/NLP services |
| `worker-analytics` | Node.js BullMQ processors for forecasting, anomaly, and supplier-risk workflows; calls Python model endpoints |
| `worker-procurement` | Node.js BullMQ processors for optimization, simulation, and recommendation workflows; calls Python OR-Tools/simulation endpoints |
| `ai-service-document` | Private Python FastAPI service for PDF processing, OCR, and structured extraction |
| `ai-service-ml` | Private Python FastAPI service for embeddings, forecasting, anomaly detection, and supplier-risk inference |
| `ai-service-optimization` | Private Python FastAPI service for OR-Tools optimization, simulation, and LLM/RAG tasks (may be combined for the MVP) |
| `minio` | Local S3-compatible object storage for documents, data extracts, and model artifacts |
| `minio-init` (optional) | Creates the private local bucket for documents and model artifacts |

For the MVP, Python AI services may be grouped into one or two containers with distinct routers/modules. Split containers by workload when model dependencies, memory/CPU needs, or scaling patterns justify it. Node.js BullMQ workers call the Python services over the private Docker network; Python services do not consume BullMQ directly.

Configure local MongoDB as a single-node replica set and initialize it during Docker Compose startup. Redis must use persistence and settings compatible with BullMQ. Python AI service containers should have a pinned `pyproject.toml`/lockfile and private health/readiness endpoints.

---

## 18.2 Deployment

A practical deployment approach:

**Frontend:** Vercel or a cloud-hosted static site/container.

**Express.js API and BullMQ workers:** A Node.js container platform such as AWS ECS or a simpler hosted Docker service for the MVP. Deploy API and worker processes separately so they can scale independently.

**AI/ML runtime:** Python FastAPI services run in dedicated private containers. Node.js BullMQ workers invoke them over authenticated internal HTTP; model artifacts are loaded from private object storage or a controlled local cache.

**Database:** MongoDB Atlas or a managed/self-hosted MongoDB replica set with transaction support and the required Vector Search capability.

**Object storage:** AWS S3 or compatible private object storage.

**Queue/cache:** Managed Redis or a hosted Redis service configured for BullMQ's persistence and availability requirements.

---

## 18.3 CI/CD

GitHub Actions should run:

1. JavaScript formatting and lint checks (Prettier and ESLint).
2. Node.js unit and integration tests (Jest or Vitest, plus Supertest).
3. Python formatting/lint and tests (Ruff and pytest).
4. Frontend component and build checks.
5. MongoDB model/index setup validation and migration/setup-script checks.
6. Python AI/ML model evaluation smoke tests and OR-Tools feasibility tests.
7. Docker image builds for frontend, Express API, Node.js workers, and Python AI services.
8. Dependency and container security checks.
9. Deployment workflow.

MongoDB collection indexes and schema changes must be handled explicitly through version-controlled setup/migration scripts. Test index changes against a copy of representative data before deploying them.

---

## 18.4 Environment Configuration

Maintain separate settings for:

- Development.
- Testing.
- Staging.
- Production.

Validate required environment variables at application startup.

Never commit credentials, API keys, private service tokens, or production database/Redis URLs to GitHub. Use the cloud provider's secret manager or an equivalent managed secret store in deployed environments.

---

# 19. DEVELOPMENT ROADMAP

The recommended implementation timeline is 10–12 weeks.

The purpose of this roadmap is to deliver a functioning MVP without trying to build every advanced capability simultaneously.

## PHASE 1: Foundation and Requirements

**Week 1**

Tasks:

- Finalize MVP requirements.
- Create system architecture.
- Design database entities.
- Create GitHub repository.
- Set up frontend.
- Set up Express.js backend with JavaScript.
- Configure the MongoDB replica set, Mongoose models, and version-controlled index/setup scripts.
- Configure Redis and BullMQ queues.
- Create the Python AI service skeleton using FastAPI, Pydantic, `pyproject.toml`, and a pinned `uv` lockfile.
- Create the Node.js BullMQ worker process and private AI-service HTTP client.
- Configure Docker Compose for frontend, Express API, MongoDB replica set, Redis, MinIO, Node.js workers, and the Python AI service.
- Build authentication.
- Build a thin end-to-end slice: document upload → BullMQ job → Node.js worker → private Python FastAPI echo/OCR stub → validated result stored in MongoDB.

Deliverable:

A running MERN application with login, organization management, basic navigation, and one working job path from the Express API through BullMQ and a Node.js worker to a private Python FastAPI service.

## PHASE 2: Product and Supplier Management

**Week 2**

Tasks:

- Product CRUD.
- Supplier CRUD.
- Warehouse CRUD.
- CSV upload structure.
- Inventory data model.
- Supplier-product relationships.
- Role-based access control.
- Synthetic data generator (model dataset and load-test dataset; see Section 14).

Deliverable:

A working procurement data-management application with generated demo data.

## PHASE 3: Document Intelligence

**Weeks 3–4**

Tasks:

- Document upload.
- Private object storage.
- OCR processing.
- NLP entity extraction.
- Structured data validation.
- Product matching.
- Human correction workflow.
- Store match confirmations and corrections as labeled feedback.
- Background job management.

Deliverable:

Users can upload invoices and convert them into structured procurement records.

## PHASE 4: Inventory and Demand Forecasting

**Week 5**

Tasks:

- Inventory movement APIs.
- Sales history import.
- Forecasting dataset generation.
- Baseline forecasting.
- Python XGBoost quantile forecasting with baseline comparisons.
- Prediction intervals (quantile forecasts).
- Model evaluation.
- Forecast-versus-actual tracking.
- Forecast dashboard.

Deliverable:

Working inventory intelligence and demand forecasting.

## PHASE 5: Supplier and Price Intelligence

**Week 6**

Tasks:

- Supplier delivery history.
- Supplier metrics.
- Price normalization.
- Scikit-learn `IsolationForest` implemented in Python.
- Python XGBoost supplier-risk classifier with calibrated probabilities.
- Model evaluation.
- Alert creation.
- Store anomaly review decisions as labeled data.

Deliverable:

Supplier performance and anomaly detection dashboards.

## PHASE 6: Optimization Engine

**Week 7**

Tasks:

- Reorder point calculations.
- Safety-stock logic (using forecast uncertainty and supplier delivery risk).
- Supplier constraint handling.
- Google OR-Tools (Python) optimization.
- Recommendation generation.
- Recommendation approval workflows.

Deliverable:

A complete purchasing recommendation engine.

## PHASE 7: Simulation Harness and Recommendation Explanations

**Week 8**

Tasks:

- Simulation engine that replays historical or synthetic periods without look-ahead.
- Baseline reorder policies (fixed reorder point and min/max).
- Policy comparison metrics (stockouts, fill rate, holding cost, total cost).
- LLM integration for recommendation explanations.
- Output validation (every figure in an explanation must exist in the structured recommendation data).
- Explanation grounding tests.

Deliverable:

A simulation report comparing SupplySense with baseline policies, and grounded explanations for every recommendation.

## PHASE 8: Dashboard Integration and Testing

**Week 9**

Tasks:

- Integrate all modules.
- Build dashboard metrics.
- Add notifications.
- Improve error handling.
- Integration tests.
- End-to-end tests.
- Security testing.
- Load testing against the load-test dataset.
- Model performance monitoring view.

Deliverable:

A complete end-to-end product workflow.

## PHASE 9: Deployment and Final Polish

**Weeks 10–12**

Tasks:

- AI Procurement Assistant (Could tier, Module 9): time-boxed to Week 10. Deliver a reduced version (a small set of grounded backend tools, evidence references, and grounding tests), or defer it if earlier phases are behind schedule.
- Finalize Docker configuration for the React frontend, Express.js API, dedicated Node.js BullMQ workers, and private Python FastAPI AI service containers.
- Set up CI/CD for the React frontend, Express.js API, Node.js workers, and Python AI service codebases.
- Deploy the frontend, Express.js API, Node.js workers, and private Python AI/ML services.
- Configure MongoDB backups and Redis availability/retention settings.
- Configure monitoring.
- Prepare realistic demo data.
- Write technical documentation.
- Record demonstration video.
- Prepare interview explanations.

Deliverable:

A publicly demonstrable SupplySense MVP with a professional GitHub repository.

---

# 20. PRODUCT SUCCESS METRICS

The MVP should track product usage and the usefulness of its recommendations.

## 20.1 Business Metrics

- Percentage of low-stock products identified before stockout.
- Forecast error compared with baseline.
- Percentage of recommendations accepted by users.
- Average time spent processing an invoice.
- Supplier delivery-risk prediction quality.
- Percentage of detected anomalies confirmed as worth reviewing.
- Purchasing cost in controlled historical simulations.
- Stockout and excess-inventory levels in simulations.

## 20.2 Technical Metrics

- API response time.
- Document-processing success rate.
- Average OCR processing time.
- Background job failure rate.
- Model inference latency.
- Forecast evaluation metrics.
- Database query performance.
- System uptime during testing.

## 20.3 Product Adoption Metrics

- Active users.
- Number of uploaded documents.
- Number of suppliers managed.
- Number of recommendations reviewed.
- Number of approved recommendations.
- Frequency of dashboard usage.

The platform should not claim real-world cost savings without verified operational evidence.

---

# 21. RISKS AND MITIGATION STRATEGIES

| Risk | Impact | Mitigation |
|---|---|---|
| Poor document quality | Incorrect data extraction | Confidence scoring and human review |
| Product matching errors | Incorrect inventory aggregation | Attribute validation and manual confirmation |
| Insufficient sales history | Weak forecasts | Baselines and insufficient-data warnings |
| Supplier data imbalance | Unreliable risk predictions | Minimum-history requirements and calibrated probabilities |
| False anomaly alerts | User distrust | Better normalization and review feedback |
| Incorrect optimization inputs | Bad purchase recommendations | Input validation and feasibility checks |
| LLM hallucinations | Misleading explanations | Tool-based grounding and output validation |
| Duplicate background jobs | Inconsistent records | Idempotency and database constraints |
| Tenant data leakage | Security incident | Tenant-aware authorization and isolation testing |
| Excessive MVP scope | Incomplete product | Strict phase-based prioritization and the Must/Should/Could tiers in Section 4.3 |
| Synthetic-data circularity | Overstated model performance | Hidden generator parameters, hard-negative examples, time-based holdouts, and clear labeling of synthetic results |
| Node.js–Python AI service contract drift | Runtime integration failures | Versioned OpenAPI/JSON Schema contracts, Pydantic/Zod validation, generated or checked Node.js client, and contract tests in CI (Section 7.4) |
| Model performance decay | Recommendations degrade silently | Forecast-versus-actual monitoring, retraining triggers, and champion/challenger promotion (Section 6.6) |

---

# 22. MVP ACCEPTANCE CHECKLIST

The product is ready for its first public demonstration when the following requirements are met.

## Product Foundation
- [ ] User registration and login work.
- [ ] Organization management works.
- [ ] Role-based permissions work.
- [ ] Product, supplier, and warehouse records can be managed.
- [ ] Organization data isolation is tested.

## Document Intelligence
- [ ] PDF and image uploads work.
- [ ] OCR extraction works.
- [ ] NLP extraction returns structured fields.
- [ ] Users can review extracted data.
- [ ] Duplicate documents are handled.
- [ ] Failed processing jobs are visible.

## Inventory Intelligence
- [ ] Inventory can be imported.
- [ ] Stock movements are tracked.
- [ ] Current inventory position can be calculated.
- [ ] Demand forecasts can be generated.
- [ ] Forecasts can be evaluated and visualized.
- [ ] Insufficient-data cases are handled.
- [ ] Forecasts include prediction intervals.
- [ ] Forecast-versus-actual performance is tracked.

## Supplier Intelligence
- [ ] Supplier delivery records are available.
- [ ] Late-delivery probabilities can be generated.
- [ ] Risk predictions can be evaluated.
- [ ] Supplier metrics are visible.

## Price Intelligence
- [ ] Purchase prices are normalized.
- [ ] Anomaly detection works.
- [ ] Users can review anomalies.
- [ ] Historical comparisons are visible.

## Procurement Intelligence
- [ ] Reorder quantities can be calculated.
- [ ] Supplier constraints are considered.
- [ ] Procurement recommendations are generated.
- [ ] Recommendations can be modified and approved.
- [ ] Approval history is maintained.
- [ ] Safety stock reflects forecast uncertainty and supplier delivery risk.
- [ ] Policy simulation compares recommendations with a baseline policy.

## AI Assistant (Optional - Could Tier)
- [ ] Users can ask procurement-related questions.
- [ ] Assistant responses use backend data.
- [ ] Answers reference relevant records.
- [ ] Unauthorized data access is prevented.

## Model Quality and Evaluation
- [ ] Every model has an evaluation report against its baseline.
- [ ] Results are compared with the target thresholds in Section 15.9.
- [ ] Synthetic data is clearly labeled and the generator is documented.

## Deployment
- [ ] Docker setup works.
- [ ] Production deployment is working.
- [ ] CI/CD pipeline is configured.
- [ ] Logging is available.
- [ ] Database backup procedure is documented.
- [ ] Load test results are documented.
- [ ] README and architecture documentation are complete.

---

# 23. FUTURE ENHANCEMENTS

Once the MVP is stable, SupplySense could evolve into a more comprehensive procurement platform.

### Version 2.0: Advanced Forecasting

- Demand forecasting per warehouse.
- Intermittent-demand forecasting.
- Promotion-aware forecasting.
- Multi-product demand relationships.
- Advanced drift detection and automated retraining (basic forecast monitoring is part of the MVP).
- Automated model selection.

### Version 2.0: Advanced Supplier Intelligence

- Supplier quality prediction.
- Supplier concentration risk.
- Supplier dependency analysis.
- Geographic disruption indicators.
- Supplier recommendation rankings.

### Version 3.0: External Integrations

- ERP integrations.
- Accounting software integrations.
- Supplier APIs.
- Email-based invoice ingestion.
- E-commerce sales data.
- Barcode and warehouse scanning.

### Version 3.0: Advanced Procurement Automation

- Supplier quotation comparison.
- Purchase order draft generation.
- Automated email preparation.
- Multi-stage purchase approval.
- Budget-aware purchasing workflows.

Even in advanced versions, actual purchase placement and financial commitments should remain subject to explicit authorization.

---

# 24. PROJECT FOLDER STRUCTURE

A recommended monorepo contains the React frontend, Express.js backend, BullMQ workers, shared JavaScript contracts/utilities, and a separately managed Python AI service project. The application and orchestration layers remain JavaScript; all OCR, NLP, embedding, ML, optimization, simulation, and LLM/RAG model execution runs in Python.

```text
supplysense/
│
├── apps/
│   ├── web/                              # React.js frontend (JavaScript + Vite)
│   │   ├── src/
│   │   │   ├── components/
│   │   │   ├── features/
│   │   │   │   ├── dashboard/
│   │   │   │   ├── inventory/
│   │   │   │   ├── forecasting/
│   │   │   │   ├── suppliers/
│   │   │   │   ├── anomalies/
│   │   │   │   ├── procurement/
│   │   │   │   ├── documents/
│   │   │   │   └── assistant/
│   │   │   ├── hooks/
│   │   │   ├── services/
│   │   │   ├── routes/
│   │   │   └── main.jsx
│   │   └── package.json
│   │
│   ├── api/                              # Express.js public API
│   │   ├── src/
│   │   │   ├── modules/
│   │   │   │   ├── auth/
│   │   │   │   ├── organizations/
│   │   │   │   ├── users/
│   │   │   │   ├── products/
│   │   │   │   ├── suppliers/
│   │   │   │   ├── warehouses/
│   │   │   │   ├── inventory/
│   │   │   │   ├── documents/
│   │   │   │   ├── procurement/
│   │   │   │   ├── forecasts/
│   │   │   │   ├── anomalies/
│   │   │   │   ├── notifications/
│   │   │   │   ├── assistant/
│   │   │   │   ├── audit/
│   │   │   │   └── jobs/
│   │   │   ├── middleware/               # Auth, tenant context, validation, errors
│   │   │   ├── database/                 # Mongoose connection and models
│   │   │   ├── queues/                   # BullMQ queue registration and producers
│   │   │   ├── services/
│   │   │   ├── integrations/
│   │   │   │   └── ai-client/             # Private FastAPI client, auth, timeouts and retries
│   │   │   ├── config/
│   │   │   ├── app.js
│   │   │   └── server.js
│   │   └── package.json
│   │
│   └── worker/                           # Separate Node.js worker process entry points
│       ├── src/
│       │   ├── processors/
│       │   ├── queues/
│       │   ├── workflows/
│       │   └── worker.js
│       └── package.json
│
├── packages/
│   ├── contracts/                        # Shared JSON Schema/OpenAPI contracts and job payloads
│   └── utils/                            # Shared JavaScript utilities
│
├── ai-services/                          # Python AI/ML services (FastAPI)
│   ├── pyproject.toml
│   ├── uv.lock
│   ├── app/
│   │   ├── main.py
│   │   ├── api/
│   │   │   └── v1/
│   │   ├── core/                         # Config, auth, logging, model lifecycle
│   │   ├── schemas/                      # Pydantic request/response models
│   │   ├── document_ai/
│   │   │   ├── pdf/
│   │   │   ├── ocr/
│   │   │   └── extraction/
│   │   ├── product_matching/
│   │   │   ├── embeddings/
│   │   │   └── matching/
│   │   ├── forecasting/
│   │   │   ├── baselines/
│   │   │   ├── training/
│   │   │   ├── inference/
│   │   │   └── evaluation/
│   │   ├── anomaly_detection/
│   │   ├── supplier_risk/
│   │   ├── optimization/
│   │   ├── simulation/
│   │   ├── llm_assistant/
│   │   └── common/
│   └── tests/
│
├── infrastructure/
│   ├── docker/
│   ├── scripts/
│   ├── monitoring/
│   ├── load-tests/
│   └── deployment/
│
├── datasets/
│   ├── generator/                        # Seeded Python synthetic-data and sample-document generator
│   ├── synthetic/
│   ├── sample_documents/
│   └── evaluation/
│
├── docs/
│   ├── architecture.md
│   ├── database-design.md
│   ├── api-specification.md
│   ├── queue-workflows.md
│   ├── ai-pipeline.md
│   ├── model-evaluation.md
│   ├── simulation.md
│   └── data-generation.md
│
├── docker-compose.yml
├── .env.example
├── .nvmrc
├── package.json                         # npm workspaces and root scripts
├── README.md
└── .github/
    └── workflows/
```

The Express.js application owns the public API, application rules, MongoDB persistence, and BullMQ orchestration. Node.js workers call private Python FastAPI services for AI/ML execution, validate their responses, and persist results through Mongoose. Python services do not consume BullMQ or write business records. The frontend communicates with the Express.js API, not directly with Redis, BullMQ, or Python AI endpoints.

---

# 25. FINAL PRODUCT DEFINITION

SupplySense is not simply an inventory tracker, an analytics dashboard, or an AI chatbot.

It is an integrated procurement intelligence platform.

Its main purpose is to connect different types of business information and convert that information into better purchasing decisions.

The platform combines:

| Capability | Technology / Approach |
|---|---|
| Document understanding | PyMuPDF + PaddleOCR + Python NLP extraction |
| Product normalization | Sentence Transformers embeddings + MongoDB Vector Search / cosine similarity + attribute matching |
| Demand prediction | XGBoost quantile regression + Python forecasting baselines |
| Price monitoring | Scikit-learn IsolationForest + robust statistical baselines |
| Supplier evaluation | XGBoost classification + calibrated probabilities |
| Purchasing decisions | Google OR-Tools (Python) |
| Business explanations | Python LLM SDK + RAG with tenant-scoped context retrieved by Express |
| Backend execution | Express.js + Node.js + BullMQ + Redis, invoking private Python FastAPI AI/ML services from worker processes |

The most important product workflow is:

**Business Data → Document Intelligence → Product Standardization → Predictive Analytics → Procurement Optimization → Human Approval**

The system should ultimately help a procurement manager understand not just what is happening in the warehouse, but what is likely to happen next and what action should be considered.

## Definition of Done

The initial product will be considered successfully implemented when a business can upload its historical procurement information, process documents, maintain an inventory and supplier database, generate and evaluate AI predictions, receive explainable purchasing recommendations, and approve or reject those recommendations through a secure, deployed application.

**The ultimate engineering objective is to demonstrate that a JavaScript MERN application can reliably orchestrate multiple specialized Python AI/ML models through private service APIs, producing measurable results and meaningful business value without mixing application ownership, queue orchestration, and model execution.**

---

# 26. MERN + PYTHON AI/ML TECHNICAL REFERENCES

The following official or project documentation supports the proposed MERN application and Python AI/ML implementation choices. Pin package versions and verify compatibility when implementation begins.

**MERN application and orchestration**
- [React documentation](https://react.dev/)
- [Express.js documentation](https://expressjs.com/)
- [MongoDB Node.js driver documentation](https://www.mongodb.com/docs/drivers/node/current/)
- [MongoDB transactions](https://www.mongodb.com/docs/drivers/node/current/crud/transactions/)
- [MongoDB Vector Search](https://www.mongodb.com/docs/vector-search/)
- [Mongoose documentation](https://mongoosejs.com/docs/)
- [BullMQ documentation](https://docs.bullmq.io/)

**Python AI/ML services and models**
- [FastAPI documentation](https://fastapi.tiangolo.com/)
- [Pydantic documentation](https://docs.pydantic.dev/)
- [PaddleOCR documentation](https://www.paddleocr.ai/main/en/)
- [PyMuPDF documentation](https://pymupdf.readthedocs.io/)
- [spaCy documentation](https://spacy.io/usage)
- [Hugging Face Transformers documentation](https://huggingface.co/docs/transformers/index)
- [Sentence Transformers documentation](https://www.sbert.net/)
- [XGBoost Python documentation](https://xgboost.readthedocs.io/en/stable/python/)
- [XGBoost quantile regression and prediction intervals](https://xgboost.readthedocs.io/en/latest/python/examples/prediction_intervals.html)
- [scikit-learn IsolationForest documentation](https://scikit-learn.org/stable/modules/generated/sklearn.ensemble.IsolationForest.html)
- [Google OR-Tools Python documentation](https://developers.google.com/optimization/introduction/python)

**Python environment and testing**
- [uv documentation](https://docs.astral.sh/uv/)
- [pytest documentation](https://docs.pytest.org/)
- [Ruff documentation](https://docs.astral.sh/ruff/)

**Implementation note:** Validate Python package compatibility, OCR accuracy, model quality, memory use, inference latency, and Node.js-to-Python service contracts in Docker early. Keep the Python services private and make Node.js the only layer that reads or writes business records in MongoDB.
