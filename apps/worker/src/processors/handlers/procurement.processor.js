/**
 * Real MERN procurement & supplier-risk processors.
 * Executes deterministic reorder-point recommendation generation and live
 * supplier delivery metric recomputation asynchronously in BullMQ.
 */
export function createProcurementOptimizationProcessor({
  generateRuleBasedRecommendations,
  createNotification,
}) {
  return async function handleProcurementOptimization({ data, reportProgress }) {
    const organizationId = data.organizationId;
    await reportProgress(20, 'analyzing_inventory', 'Analyzing inventory positions vs reorder points...');

    const created = await generateRuleBasedRecommendations({
      organizationId,
      warehouseId: data.warehouseId || null,
      lookbackDays: Number(data.lookbackDays || 30),
      horizonDays: Number(data.horizonDays || 14),
    });

    await reportProgress(85, 'notifying_buyers', `Generated ${created.length} draft recommendation(s)...`);

    if (created.length > 0 && createNotification) {
      await createNotification({
        organizationId,
        type: 'recommendation_pending',
        severity: 'info',
        title: `${created.length} New Purchase Recommendation(s)`,
        message: 'Background rule-based reorder drafts are awaiting human review and approval.',
        link: '/procurement',
        dedupeKey: `pending_recs:${new Date().toISOString().slice(0, 10)}`,
      });
    }

    return {
      status: 'completed',
      progress: 100,
      stage: 'completed_rule_based',
      safeMessage: `Generated ${created.length} rule-based recommendation(s) via BullMQ worker. OR-Tools optimization unlocks in Phase C Python AI.`,
    };
  };
}

export function createSupplierRiskProcessor({
  Supplier,
  Organization,
  recomputeSupplierMetrics,
  createNotification,
}) {
  return async function handleSupplierRisk({ data, reportProgress }) {
    const organizationId = data.organizationId;
    const filter = { organizationId, status: { $ne: 'archived' } };
    if (data.supplierId) filter._id = data.supplierId;

    await reportProgress(15, 'loading_suppliers', 'Loading supplier records...');
    const [suppliers, org] = await Promise.all([
      Supplier.find(filter).select('_id name').lean(),
      Organization ? Organization.findById(organizationId).select('settings').lean() : null,
    ]);

    if (suppliers.length === 0) {
      return {
        status: 'completed',
        progress: 100,
        stage: 'no_suppliers',
        safeMessage: 'No active suppliers found to recompute.',
      };
    }

    const mediumMax = org?.settings?.riskThresholds?.mediumMax ?? 0.5;
    let flaggedCount = 0;

    for (let i = 0; i < suppliers.length; i += 1) {
      const supplier = suppliers[i];
      const metrics = await recomputeSupplierMetrics(organizationId, supplier._id);
      const deliveredOrders = Number(metrics?.deliveredOrders || 0);
      const lateRate = Number(metrics?.lateDeliveryRate || 0);

      if (deliveredOrders >= 3 && lateRate > mediumMax && createNotification) {
        flaggedCount += 1;
        await createNotification({
          organizationId,
          type: 'supplier_risk',
          severity: 'warning',
          title: `Elevated Delivery Risk: ${supplier.name}`,
          message: `Worker metric refresh detected ${Math.round(lateRate * 100)}% late deliveries across ${deliveredOrders} deliveries.`,
          link: `/suppliers/${supplier._id}`,
          dedupeKey: `supplier_risk:${supplier._id}:${new Date().toISOString().slice(0, 10)}`,
        });
      }

      const pct = 20 + Math.round(((i + 1) / suppliers.length) * 70);
      await reportProgress(pct, 'recomputing_metrics', `Updated metrics for ${i + 1}/${suppliers.length} supplier(s)...`);
    }

    return {
      status: 'completed',
      progress: 100,
      stage: 'metrics_updated_pending_ml',
      safeMessage: `Recomputed delivery metrics for ${suppliers.length} supplier(s) (${flaggedCount} elevated risk alert(s)). ML risk classifier unlocks in Phase C.`,
    };
  };
}
