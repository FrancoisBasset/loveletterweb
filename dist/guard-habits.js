// Successful deductions reveal little about a player's favourite blind guess.
// A Guard cannot name a Guard. Eight prior observations soften small samples.
const PRIOR = Array.from({ length: 10 }, (_, rank) => rank === 1 ? 0 : 0.085);

export function blindGuardRisks(counts) {
  if (!counts) return PRIOR;
  const total = counts.reduce((sum, n) => sum + n, 0);
  // Even a habitual caller sometimes has better clues about the current target.
  return PRIOR.map((prior, rank) => Math.min(0.65, (8 * prior + counts[rank]) / (8 + total)));
}
