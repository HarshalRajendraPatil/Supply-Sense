const MS_PER_DAY = 24 * 60 * 60 * 1000;

/**
 * Converts a date input to a UTC Date normalized to midnight (00:00:00.000Z).
 * @param {Date|string|number} input
 * @returns {Date}
 */
export function startOfUtcDay(input) {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) {
    throw new TypeError(`Invalid date: ${input}`);
  }
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Computes signed whole-day difference (end - start) using UTC day boundaries.
 * Positive means `end` is later than `start`.
 * @param {Date|string|number} start
 * @param {Date|string|number} end
 * @returns {number}
 */
export function daysBetweenUtc(start, end) {
  return Math.round((startOfUtcDay(end).getTime() - startOfUtcDay(start).getTime()) / MS_PER_DAY);
}

/**
 * Determines whether a delivery is late given an explicit grace period (PRD Section 5.8.3).
 * @param {Date|string} promisedDeliveryDate
 * @param {Date|string} actualDeliveryDate
 * @param {number} [graceDays=0]
 * @returns {{ isLate: boolean, delayDays: number }}
 */
export function evaluateDeliveryTimeliness(
  promisedDeliveryDate,
  actualDeliveryDate,
  graceDays = 0,
) {
  const rawDelay = daysBetweenUtc(promisedDeliveryDate, actualDeliveryDate);
  const effectiveGrace = Math.max(0, Number(graceDays) || 0);
  return {
    isLate: rawDelay > effectiveGrace,
    delayDays: Math.max(0, rawDelay),
  };
}

/**
 * Adds a number of days to a date, returning a new Date instance.
 * @param {Date|string|number} input
 * @param {number} days
 * @returns {Date}
 */
export function addDaysUtc(input, days) {
  const d = new Date(input);
  return new Date(d.getTime() + days * MS_PER_DAY);
}
