/**
 * Set a model's customer price (Section 15). Operator-only; reads DATABASE_URL.
 *
 *   npm run set-price -- --model base44.generate-image --unit image --credits 5 \
 *     --direct-cost-usd 0.004 --lowest-credit-price-usd 0.01
 *
 * --direct-cost-usd           what one unit costs us, from the provider's confirmed pricing
 * --lowest-credit-price-usd   the least any customer pays for one credit (cheapest plan or pack)
 * --credits                   optional: omit to use the standard formula, cost x 1.2 x 1,000, rounded up
 * --margin                    optional margin target, default 0.6
 *
 * Refuses prices below the margin floor. Approved jobs keep the price they were approved at.
 */
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createPool } from './db.js';
import { CostGateway } from './gateway.js';

const toMicros = (usd: string, name: string): number => {
  const n = Number(usd);
  if (!Number.isFinite(n) || n < 0) throw new Error(`--${name} must be a number of US dollars`);
  return Math.round(n * 1_000_000);
};

export async function main(argv: string[]): Promise<string> {
  const { values: v } = parseArgs({
    args: argv,
    options: {
      model: { type: 'string' }, unit: { type: 'string' }, credits: { type: 'string' },
      'direct-cost-usd': { type: 'string' }, 'lowest-credit-price-usd': { type: 'string' }, margin: { type: 'string' },
    },
  });
  for (const k of ['model', 'unit', 'direct-cost-usd', 'lowest-credit-price-usd'] as const) {
    if (!v[k]) throw new Error(`--${k} is required`);
  }
  const db = createPool();
  try {
    const r = await new CostGateway(db).setPrice({
      providerModelId: v.model!, unit: v.unit!, creditsPerUnit: v.credits ? Number(v.credits) : undefined,
      directCostMicrosPerUnit: toMicros(v['direct-cost-usd']!, 'direct-cost-usd'),
      lowestCreditPriceMicros: toMicros(v['lowest-credit-price-usd']!, 'lowest-credit-price-usd'),
      marginTarget: v.margin ? Number(v.margin) : undefined,
    });
    return `Price set: ${v.credits} credits per ${v.unit} for ${v.model} (floor ${r.floorCreditsPerUnit}).`;
  } finally {
    await db.end();
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).then(console.log, (e) => { console.error(e.message); process.exitCode = 1; });
}
