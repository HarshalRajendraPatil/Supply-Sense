import mongoose from 'mongoose';

const demandForecastSchema = new mongoose.Schema(
  {
    organizationId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Organization',
      required: true,
      index: true,
    },
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    warehouseId: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', required: true },
    forecastPeriodStart: { type: Date, required: true },
    forecastPeriodEnd: { type: Date, required: true },
    horizonDays: { type: Number, required: true },
    predictedQuantity: { type: Number, required: true },
    lowerBound: { type: Number, default: null },
    upperBound: { type: Number, default: null },
    isBaselineFallback: { type: Boolean, default: false },
    insufficientDataWarning: { type: Boolean, default: false },
    modelVersionId: { type: mongoose.Schema.Types.ObjectId, ref: 'ModelVersion', default: null },
    inputCutoffAt: { type: Date, required: true },
    generatedAt: { type: Date, default: () => new Date() },
  },
  { timestamps: true, collection: 'demandForecasts' },
);

demandForecastSchema.index({ organizationId: 1, productId: 1, warehouseId: 1, generatedAt: -1 });

export const DemandForecast = mongoose.model('DemandForecast', demandForecastSchema);
