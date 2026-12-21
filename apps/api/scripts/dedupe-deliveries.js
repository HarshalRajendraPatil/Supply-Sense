import { connectDatabase, disconnectDatabase } from '../src/database/connection.js';
import { Delivery } from '../src/database/models/index.js';

const STATUS_RANK = {
  on_time: 4,
  late: 3,
  cancelled: 2,
  partial: 1,
};

/**
 * Idempotent migration that consolidates legacy duplicate Delivery records
 * per (organizationId, purchaseOrderId) into a single canonical record.
 * Pass `--create-index` after verifying clean output to apply the unique index.
 */
async function dedupeDeliveries() {
  const apply = process.argv.includes('--apply');
  const createIndex = process.argv.includes('--create-index');

  await connectDatabase();

  const duplicateGroups = await Delivery.aggregate([
    {
      $group: {
        _id: { organizationId: '$organizationId', purchaseOrderId: '$purchaseOrderId' },
        ids: { $push: '$_id' },
        count: { $sum: 1 },
      },
    },
    { $match: { count: { $gt: 1 } } },
  ]);

  let groupsMerged = 0;
  let docsDeleted = 0;

  for (const group of duplicateGroups) {
    const docs = await Delivery.find({ _id: { $in: group.ids } }).sort({ updatedAt: -1, createdAt: -1 });
    if (docs.length <= 1) continue;

    // Prefer finalized deliveries over partial, then highest revision, then most recently updated
    docs.sort((a, b) => {
      const rankDiff = (STATUS_RANK[b.deliveryStatus] || 0) - (STATUS_RANK[a.deliveryStatus] || 0);
      if (rankDiff !== 0) return rankDiff;
      const revDiff = (b.revision || 1) - (a.revision || 1);
      if (revDiff !== 0) return revDiff;
      return new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime();
    });

    const winner = docs[0];
    const extras = docs.slice(1);

    if (apply) {
      const mergedItems = new Map();
      for (const doc of docs) {
        for (const item of doc.deliveredItems || []) {
          const pid = String(item.productId);
          const prev = mergedItems.get(pid);
          if (!prev) {
            mergedItems.set(pid, {
              productId: item.productId,
              quantityDelivered: Number(item.quantityDelivered || 0),
              qualityIssue: Boolean(item.qualityIssue),
              notes: item.notes || '',
            });
          } else {
            prev.quantityDelivered = Math.max(prev.quantityDelivered, Number(item.quantityDelivered || 0));
            prev.qualityIssue = prev.qualityIssue || Boolean(item.qualityIssue);
            if (!prev.notes && item.notes) prev.notes = item.notes;
          }
        }
      }
      winner.deliveredItems = [...mergedItems.values()];
      winner.receivedIntoInventory = docs.some((d) => Boolean(d.receivedIntoInventory));
      winner.revision = Math.max(...docs.map((d) => Number(d.revision || 1)));
      const noteParts = [...new Set(docs.map((d) => String(d.notes || '').trim()).filter(Boolean))];
      if (noteParts.length > 0) winner.notes = noteParts.join(' | ').slice(0, 500);
      await winner.save();
      await Delivery.deleteMany({ _id: { $in: extras.map((e) => e._id) } });
    }

    groupsMerged += 1;
    docsDeleted += extras.length;
  }

  if (createIndex) {
    if (!apply && duplicateGroups.length > 0) {
      throw new Error(
        `Refusing to create unique index while ${duplicateGroups.length} duplicate group(s) remain. Re-run with --apply --create-index.`,
      );
    }
    await Delivery.collection.createIndex(
      { organizationId: 1, purchaseOrderId: 1 },
      { unique: true, name: 'uniq_org_po_delivery' },
    );
    console.log('Created unique index uniq_org_po_delivery on deliveries.');
  }

  await disconnectDatabase();
  console.log(
    apply
      ? `Consolidated ${groupsMerged} duplicate PO delivery group(s), removed ${docsDeleted} extra document(s).`
      : `Dry run complete: found ${groupsMerged} duplicate PO delivery group(s) (${docsDeleted} extra doc(s)). Pass --apply to merge.`,
  );
}

dedupeDeliveries().catch((err) => {
  console.error('Delivery deduplication failed:', err);
  process.exit(1);
});
