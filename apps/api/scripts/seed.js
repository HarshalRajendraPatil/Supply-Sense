import bcrypt from 'bcryptjs';
import {
  addDaysUtc,
  normalizeDocumentIdentifier,
  normalizeUnitPriceMinor,
  startOfUtcDay,
  toMinorUnits,
} from '@supplysense/utils';
import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import {
  AuditLog,
  Delivery,
  Document,
  InventoryBalance,
  InventoryMovement,
  Invoice,
  Notification,
  Organization,
  OrganizationMember,
  ProcessingJob,
  ProcurementRecommendation,
  Product,
  PurchaseOrder,
  SalesHistory,
  Supplier,
  SupplierProduct,
  User,
  Warehouse,
} from '../src/database/models/index.js';
import { recomputeSupplierMetrics } from '../src/modules/suppliers/suppliers.service.js';
import {
  computeLineItemsTotals,
  generateRuleBasedRecommendations,
} from '../src/modules/procurement/procurement.service.js';
import { getStorageAdapter } from '../src/services/storage/storageAdapter.js';

const DEMO_ORG_NAME = 'Meridian Industrial Supply (Synthetic Demo)';
const DEMO_PASSWORD = process.env.DEMO_SEED_PASSWORD || 'Demo@1234';

async function seed() {
  await connectDatabase();

  const existingOrg = await Organization.findOne({ name: DEMO_ORG_NAME });
  if (existingOrg) {
    console.log(`Demo organization "${DEMO_ORG_NAME}" already exists (id=${existingOrg._id}). Skipping duplicate seed.`);
    await disconnectDatabase();
    return;
  }

  console.log('Seeding synthetic demo data for SupplySense...');
  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);

  const org = await Organization.create({
    name: DEMO_ORG_NAME,
    defaultCurrency: 'INR',
    timezone: 'Asia/Kolkata',
    isDemoSynthetic: true,
    settings: {
      lateDeliveryGraceDays: 1,
      monthlyBudgetMinor: toMinorUnits(2500000, 'INR'),
      defaultSafetyStockDays: 7,
      riskThresholds: { lowMax: 0.2, mediumMax: 0.5 },
    },
  });

  const userSpecs = [
    { name: 'Aarav Mehta (Admin)', email: 'admin@supplysense.demo', role: 'admin' },
    { name: 'Priya Nair (Procurement)', email: 'procurement@supplysense.demo', role: 'procurement_manager' },
    { name: 'Rohan Kulkarni (Inventory)', email: 'inventory@supplysense.demo', role: 'inventory_manager' },
    { name: 'Ananya Rao (Viewer)', email: 'viewer@supplysense.demo', role: 'viewer' },
  ];

  const usersByRole = {};
  for (const spec of userSpecs) {
    let user = await User.findOne({ email: spec.email });
    if (!user) {
      user = await User.create({
        name: spec.name,
        email: spec.email,
        passwordHash,
        status: 'active',
      });
    }
    await OrganizationMember.create({
      organizationId: org._id,
      userId: user._id,
      role: spec.role,
      status: 'active',
    });
    usersByRole[spec.role] = user;
  }

  const adminUser = usersByRole.admin;

  const warehouses = await Warehouse.insertMany([
    { organizationId: org._id, name: 'Mumbai Central Depot', code: 'MUM-01', location: 'Bhiwandi, Maharashtra', capacityUnits: 25000, isDefault: true },
    { organizationId: org._id, name: 'Bengaluru Tech Hub', code: 'BLR-01', location: 'Peenya Industrial Area, Bengaluru', capacityUnits: 18000 },
    { organizationId: org._id, name: 'Delhi North Logistics', code: 'DEL-01', location: 'Manesar, Gurugram', capacityUnits: 20000 },
  ]);

  const productSpecs = [
    { sku: 'SEN-IND-500', canonicalName: 'Industrial Proximity Sensor X500', category: 'Sensors', brand: 'VoltEdge', modelNumber: 'PX-500', baseUnit: 'unit', cost: 240, rop: 120, safety: 45, max: 600 },
    { sku: 'SEN-TMP-220', canonicalName: 'RTD Temperature Probe PT100', category: 'Sensors', brand: 'ThermoCore', modelNumber: 'PT-100S', baseUnit: 'unit', cost: 580, rop: 60, safety: 25, max: 300 },
    { sku: 'PLC-IO-16CH', canonicalName: '16-Channel Digital I/O Module', category: 'Automation', brand: 'LogicGrid', modelNumber: 'LG-16DIO', baseUnit: 'pcs', cost: 3400, rop: 25, safety: 10, max: 120 },
    { sku: 'PWR-DIN-24V', canonicalName: '24V DC DIN-Rail Power Supply 5A', category: 'Electrical', brand: 'VoltEdge', modelNumber: 'VE-24V5A', baseUnit: 'unit', cost: 1150, rop: 80, safety: 30, max: 360 },
    { sku: 'CBL-SHD-4C', canonicalName: 'Shielded Control Cable 4-Core (100m)', category: 'Cables', brand: 'CopperLine', modelNumber: 'CL-4C100', baseUnit: 'roll', cost: 4200, rop: 30, safety: 12, max: 140 },
    { sku: 'BRG-6205-2RS', canonicalName: 'Deep Groove Ball Bearing 6205-2RS', category: 'Mechanical', brand: 'SpinTech', modelNumber: '6205-2RS', baseUnit: 'pcs', cost: 195, rop: 200, safety: 80, max: 950 },
    { sku: 'VAL-SOL-12', canonicalName: 'Solenoid Valve 1/2" Brass 24V', category: 'Hydraulics', brand: 'FlowGuard', modelNumber: 'FG-SV12', baseUnit: 'unit', cost: 890, rop: 50, safety: 20, max: 240 },
    { sku: 'BOX-COR-L3', canonicalName: 'Corrugated Export Carton Large 5-Ply', category: 'Packaging', brand: 'PackShield', modelNumber: 'PS-5P-LG', baseUnit: 'pack', cost: 650, rop: 110, safety: 40, max: 520 },
    { sku: 'WRP-STR-500', canonicalName: 'Industrial Stretch Film 500mm', category: 'Packaging', brand: 'PackShield', modelNumber: 'PS-SF500', baseUnit: 'roll', cost: 420, rop: 90, safety: 35, max: 400 },
    { sku: 'REL-SSR-40A', canonicalName: 'Solid State Relay 40A DC-AC', category: 'Electrical', brand: 'LogicGrid', modelNumber: 'LG-SSR40', baseUnit: 'pcs', cost: 740, rop: 75, safety: 30, max: 350 },
    { sku: 'GLV-NIT-XL', canonicalName: 'Industrial Nitrile Safety Gloves (Box/100)', category: 'Safety', brand: 'SafeHands', modelNumber: 'SH-NIT-XL', baseUnit: 'box', cost: 310, rop: 100, safety: 40, max: 480 },
    { sku: 'FAN-ENC-120', canonicalName: 'Enclosure Cooling Fan 120mm 24V', category: 'Thermal', brand: 'AirFlowX', modelNumber: 'AF-12024', baseUnit: 'unit', cost: 510, rop: 65, safety: 25, max: 280 },
  ];

  const products = await Product.insertMany(
    productSpecs.map((p) => ({
      organizationId: org._id,
      sku: p.sku,
      canonicalName: p.canonicalName,
      category: p.category,
      brand: p.brand,
      modelNumber: p.modelNumber,
      baseUnit: p.baseUnit,
      defaultReorderPoint: p.rop,
      defaultSafetyStock: p.safety,
      defaultMaxStock: p.max,
      standardCostMinor: toMinorUnits(p.cost, 'INR'),
      currency: 'INR',
      specifications: { grade: 'Industrial', warrantyMonths: 12 },
    })),
  );

  const suppliers = await Supplier.insertMany([
    { organizationId: org._id, name: 'Bharat Electronics Corp', code: 'SUP-BEC', taxId: '27AAACB1234F1Z5', contactName: 'Siddharth Joshi', email: 'orders@bharatelec.demo', phone: '+91-22-4001-1200', paymentTerms: 'Net 30', quotedLeadTimeDays: 5, address: 'Andheri East, Mumbai' },
    { organizationId: org._id, name: 'Apex Industrial Components', code: 'SUP-AIC', taxId: '29AABCA5678M1Z2', contactName: 'Kavita Menon', email: 'sales@apexind.demo', phone: '+91-80-4112-3300', paymentTerms: 'Net 45', quotedLeadTimeDays: 9, address: 'Whitefield, Bengaluru' },
    { organizationId: org._id, name: 'Nordic Pack & Safety Pvt Ltd', code: 'SUP-NPS', taxId: '07AABCN9012P1Z8', contactName: 'Vikram Singh', email: 'supply@nordicpack.demo', phone: '+91-11-4550-7800', paymentTerms: 'Net 30', quotedLeadTimeDays: 6, address: 'Okhla Phase III, New Delhi' },
    { organizationId: org._id, name: 'Velocity Motion Systems', code: 'SUP-VMS', taxId: '24AAACV4321D1Z1', contactName: 'Neha Patel', email: 'dispatch@velocitymotion.demo', phone: '+91-79-4008-9900', paymentTerms: 'Net 15', quotedLeadTimeDays: 12, address: 'Sanand, Ahmedabad' },
    { organizationId: org._id, name: 'Zenith New Ventures (Unrated)', code: 'SUP-ZNV', taxId: '27AAACZ7777E1Z9', contactName: 'Arjun Verma', email: 'hello@zenithventures.demo', phone: '+91-20-4119-5500', paymentTerms: 'Net 30', quotedLeadTimeDays: 8, address: 'Hinjewadi, Pune' },
  ]);

  // Map supplier offers (multiple suppliers per SKU to demonstrate comparison)
  const offerDocs = [];
  for (let i = 0; i < products.length; i += 1) {
    const product = products[i];
    const primaryIdx = i % 3;
    const altIdx = (primaryIdx + 1) % 4;
    const primarySupplier = suppliers[primaryIdx];
    const altSupplier = suppliers[altIdx];
    const priceMinor = product.standardCostMinor;

    offerDocs.push({
      organizationId: org._id,
      supplierId: primarySupplier._id,
      productId: product._id,
      supplierProductName: `${product.canonicalName} (Std)`,
      supplierProductCode: `${primarySupplier.code}-${product.sku}`,
      packQuantity: 1,
      quotedUnit: product.baseUnit,
      lastKnownPriceMinor: priceMinor,
      normalizedUnitPriceMinor: priceMinor,
      currency: 'INR',
      moq: i % 2 === 0 ? 25 : 10,
      leadTimeDays: primarySupplier.quotedLeadTimeDays,
      isPreferred: true,
    });

    const altPrice = Math.round(priceMinor * 0.96);
    offerDocs.push({
      organizationId: org._id,
      supplierId: altSupplier._id,
      productId: product._id,
      supplierProductName: `${product.modelNumber} Bulk Pack`,
      supplierProductCode: `${altSupplier.code}-${product.sku}`,
      packQuantity: 1,
      quotedUnit: product.baseUnit,
      lastKnownPriceMinor: altPrice,
      normalizedUnitPriceMinor: normalizeUnitPriceMinor(altPrice, 1),
      currency: 'INR',
      moq: 50,
      leadTimeDays: altSupplier.quotedLeadTimeDays + 3,
      isPreferred: false,
    });
  }
  await SupplierProduct.insertMany(offerDocs);

  // Inventory balances across warehouses covering all status badges
  const stockMatrix = [
    // [productIdx, whIdx, onHand, reserved]
    [0, 0, 62, 18],   // low (pos 44 <= rop 120, > safety 45 after incoming)
    [0, 1, 210, 20],  // healthy
    [1, 0, 14, 4],    // critical
    [2, 1, 0, 0],     // out_of_stock
    [3, 0, 92, 10],   // approaching_reorder
    [4, 2, 180, 5],   // overstock
    [5, 0, 420, 40],  // healthy
    [6, 1, 38, 12],   // low
    [7, 2, 195, 25],  // healthy
    [8, 0, 45, 10],   // critical
    [9, 1, 130, 15],  // healthy
    [10, 2, 72, 18],  // low
    [11, 0, 118, 8],  // healthy
  ];

  for (const [pIdx, wIdx, onHand, reserved] of stockMatrix) {
    const product = products[pIdx];
    const wh = warehouses[wIdx];
    await InventoryBalance.create({
      organizationId: org._id,
      warehouseId: wh._id,
      productId: product._id,
      onHandQuantity: onHand,
      reservedQuantity: reserved,
      reorderPoint: product.defaultReorderPoint,
      safetyStock: product.defaultSafetyStock,
      maxStockLevel: product.defaultMaxStock,
    });
    if (onHand > 0) {
      await InventoryMovement.create({
        organizationId: org._id,
        warehouseId: wh._id,
        productId: product._id,
        movementType: 'receipt',
        quantity: onHand,
        resultingOnHand: onHand,
        resultingReserved: reserved,
        referenceType: 'import',
        referenceId: 'SYNTHETIC_DEMO_SEED',
        idempotencyKey: `seed-opening-${wh.code}-${product.sku}`,
        notes: 'Opening balance (synthetic demo data)',
        createdByUserId: adminUser._id,
        occurredAt: addDaysUtc(new Date(), -60),
      });
    }
  }

  // 12 weeks of synthetic daily/weekly sales history
  const salesRows = [];
  for (let w = 11; w >= 0; w -= 1) {
    const date = startOfUtcDay(addDaysUtc(new Date(), -w * 7));
    for (let i = 0; i < 6; i += 1) {
      const product = products[i];
      const wh = warehouses[i % warehouses.length];
      const seasonalWave = 1 + 0.25 * Math.sin(((12 - w) / 12) * Math.PI * 2);
      const qty = Math.max(4, Math.round((18 + i * 7) * seasonalWave));
      salesRows.push({
        organizationId: org._id,
        warehouseId: wh._id,
        productId: product._id,
        date,
        quantitySold: qty,
        availabilityStatus: 'available',
        sourceReference: 'SYNTHETIC_DEMO_SEED',
      });
    }
  }
  await SalesHistory.insertMany(salesRows);

  // Historical POs & Deliveries across 5 months (produces realistic spend + supplier risk profiles)
  const delayProfiles = [
    [0, 0, 1, 0, 0],     // SUP-BEC: reliable (low risk)
    [0, 2, 0, 3, 1],     // SUP-AIC: moderate (medium risk)
    [0, 0, 0, 1],        // SUP-NPS: reliable
    [4, 6, 3, 5, 2],     // SUP-VMS: frequently late (high risk)
  ];

  for (let sIdx = 0; sIdx < delayProfiles.length; sIdx += 1) {
    const supplier = suppliers[sIdx];
    const delays = delayProfiles[sIdx];
    for (let dIdx = 0; dIdx < delays.length; dIdx += 1) {
      const delay = delays[dIdx];
      const orderDate = addDaysUtc(new Date(), -(140 - dIdx * 24 - sIdx * 4));
      const promised = addDaysUtc(orderDate, supplier.quotedLeadTimeDays);
      const actual = addDaysUtc(promised, delay);
      const product = products[(sIdx * 2 + dIdx) % products.length];
      const wh = warehouses[(sIdx + dIdx) % warehouses.length];
      const orderNumber = `PO-2026-${String(sIdx + 1)}${String(dIdx + 1).padStart(2, '0')}`;
      const qty = 30 + dIdx * 10;
      const totals = computeLineItemsTotals([
        {
          productId: product._id,
          description: product.canonicalName,
          quantity: qty,
          unit: product.baseUnit,
          unitPriceMinor: product.standardCostMinor,
          discountPercent: 0,
          taxPercent: 18,
          receivedQuantity: qty,
        },
      ]);

      const po = await PurchaseOrder.create({
        organizationId: org._id,
        supplierId: supplier._id,
        warehouseId: wh._id,
        orderNumber,
        normalizedOrderNumber: normalizeDocumentIdentifier(orderNumber),
        orderDate,
        promisedDeliveryDate: promised,
        status: 'received',
        currency: 'INR',
        lineItems: totals.lineItems,
        subtotalMinor: totals.subtotalMinor,
        taxMinor: totals.taxMinor,
        totalAmountMinor: totals.totalAmountMinor,
        notes: 'Synthetic demo historical PO',
        createdByUserId: adminUser._id,
      });

      await Delivery.create({
        organizationId: org._id,
        purchaseOrderId: po._id,
        supplierId: supplier._id,
        warehouseId: wh._id,
        promisedDeliveryDate: promised,
        actualDeliveryDate: actual,
        delayDays: Math.max(0, delay),
        graceDaysApplied: 1,
        isLate: delay > 1,
        deliveredItems: [
          {
            productId: product._id,
            quantityDelivered: qty,
            qualityIssue: sIdx === 3 && dIdx === 1,
            notes: delay > 1 ? 'Carrier delay' : 'Received intact',
          },
        ],
        deliveryStatus: delay > 1 ? 'late' : 'on_time',
        receivedIntoInventory: false,
        recordedByUserId: usersByRole.inventory_manager._id,
      });

      if (dIdx < 2) {
        const invNum = `INV-${supplier.code.slice(-3)}-${100 + dIdx}`;
        await Invoice.create({
          organizationId: org._id,
          supplierId: supplier._id,
          purchaseOrderId: po._id,
          invoiceNumber: invNum,
          normalizedInvoiceNumber: normalizeDocumentIdentifier(invNum),
          invoiceDate: addDaysUtc(actual, 1),
          paymentTerms: supplier.paymentTerms,
          supplierTaxId: supplier.taxId,
          currency: 'INR',
          lineItems: totals.lineItems,
          subtotalMinor: totals.subtotalMinor,
          taxMinor: totals.taxMinor,
          totalAmountMinor: totals.totalAmountMinor,
          approvalStatus: dIdx === 0 ? 'approved' : 'pending_review',
          notes: 'Synthetic demo invoice',
          ...(dIdx === 0 ? { approvedByUserId: adminUser._id, approvedAt: new Date() } : {}),
        });
      }
    }
    await recomputeSupplierMetrics(org._id, supplier._id);
  }

  // Confirmed open PO so "Incoming Stock" displays in Inventory Position
  const openPoProduct = products[0];
  const openTotals = computeLineItemsTotals([
    {
      productId: openPoProduct._id,
      description: openPoProduct.canonicalName,
      quantity: 40,
      unit: openPoProduct.baseUnit,
      unitPriceMinor: openPoProduct.standardCostMinor,
      discountPercent: 0,
      taxPercent: 18,
    },
  ]);
  await PurchaseOrder.create({
    organizationId: org._id,
    supplierId: suppliers[0]._id,
    warehouseId: warehouses[0]._id,
    orderNumber: 'PO-2026-OPEN-01',
    normalizedOrderNumber: 'PO-2026-OPEN-01',
    orderDate: addDaysUtc(new Date(), -2),
    promisedDeliveryDate: addDaysUtc(new Date(), 4),
    status: 'confirmed',
    currency: 'INR',
    lineItems: openTotals.lineItems,
    subtotalMinor: openTotals.subtotalMinor,
    taxMinor: openTotals.taxMinor,
    totalAmountMinor: openTotals.totalAmountMinor,
    notes: 'Incoming replenishment (synthetic demo)',
    createdByUserId: usersByRole.procurement_manager._id,
  });

  // Sample stored document awaiting manual review
  const storage = getStorageAdapter();
  const sampleCsv = Buffer.from(
    'description,quantity,unit,unit_price\nIndustrial Proximity Sensor X500,50,unit,240\n24V DC DIN-Rail Power Supply 5A,15,unit,1150\n',
  );
  const storageKey = `${org._id}/seed-sample-invoice.csv`;
  const stored = await storage.putObject(storageKey, sampleCsv);
  const sampleDoc = await Document.create({
    organizationId: org._id,
    supplierId: suppliers[0]._id,
    documentType: 'invoice',
    originalFileName: 'sample_bharat_invoice_nov2026.csv',
    storageDriver: storage.driverName,
    storageKey,
    fileHash: stored.sha256,
    mimeType: 'text/csv',
    fileSize: stored.size,
    processingStatus: 'awaiting_review',
    extraction: {
      source: 'manual',
      supplierName: suppliers[0].name,
      invoiceNumber: 'INV-BEC-DEMO-901',
      invoiceDate: new Date().toISOString().slice(0, 10),
      paymentTerms: 'Net 30',
      supplierTaxId: suppliers[0].taxId,
      currency: 'INR',
      lineItems: [
        {
          productId: products[0]._id,
          description: products[0].canonicalName,
          quantity: 50,
          unit: 'unit',
          unitPriceMinor: toMinorUnits(240, 'INR'),
          discountPercent: 0,
          taxPercent: 18,
          confidence: 0.96,
        },
      ],
      notes: 'Synthetic sample awaiting manual approval to convert into an Invoice.',
    },
    uploadedByUserId: usersByRole.procurement_manager._id,
    uploadCompletedAt: new Date(),
  });

  await ProcessingJob.create({
    organizationId: org._id,
    jobType: 'document_ocr_nlp',
    stage: 'pending_worker_setup',
    entityType: 'document',
    entityId: sampleDoc._id,
    bullmqQueue: 'document-processing',
    status: 'awaiting_review',
    idempotencyKey: `seed-doc-job-${sampleDoc._id}`,
    progress: 100,
    safeMessage: 'Sample document stored locally and ready for manual review/approval.',
    requestedByUserId: adminUser._id,
  });

  // Generate rule-based draft procurement recommendations from real seeded inventory
  const recs = await generateRuleBasedRecommendations({
    organizationId: org._id,
    lookbackDays: 60,
    horizonDays: 14,
  });

  await Notification.insertMany([
    {
      organizationId: org._id,
      type: 'out_of_stock',
      severity: 'critical',
      title: 'OUT OF STOCK: PLC-IO-16CH',
      message: '16-Channel Digital I/O Module has 0 on-hand units at Bengaluru Tech Hub.',
      link: '/inventory?sku=PLC-IO-16CH',
      dedupeKey: `seed-oos-${products[2]._id}`,
    },
    {
      organizationId: org._id,
      type: 'supplier_risk',
      severity: 'warning',
      title: 'High Late-Delivery Rate: Velocity Motion Systems',
      message: '4 of 5 historical deliveries arrived past the promised date + 1 day grace period.',
      link: `/suppliers/${suppliers[3]._id}`,
      dedupeKey: `seed-risk-${suppliers[3]._id}`,
    },
    {
      organizationId: org._id,
      type: 'recommendation_pending',
      severity: 'info',
      title: `${recs.length} Procurement Recommendation(s) Pending Review`,
      message: 'Deterministic rule-based reorder drafts are ready for human approval.',
      link: '/procurement',
      dedupeKey: 'seed-recs-pending',
    },
  ]);

  await AuditLog.insertMany([
    {
      organizationId: org._id,
      userId: adminUser._id,
      entityType: 'organization',
      entityId: String(org._id),
      action: 'synthetic_demo_seeded',
      afterState: { products: products.length, suppliers: suppliers.length, warehouses: warehouses.length, recommendations: recs.length },
    },
  ]);

  console.log('\nSeed complete! Demo accounts (all password:', DEMO_PASSWORD, '):');
  for (const spec of userSpecs) {
    console.log(`  - ${spec.role.padEnd(20)} ${spec.email}`);
  }
  console.log(`  Created ${warehouses.length} warehouses, ${products.length} products, ${suppliers.length} suppliers, ${recs.length} recommendations.`);

  await disconnectDatabase();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
