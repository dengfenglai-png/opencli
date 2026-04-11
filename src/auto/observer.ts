/**
 * Observer — takes DOM snapshots after each action for LLM feedback.
 */

import type { IPage } from '../types.js';

const MAX_SNAPSHOT_LENGTH = 15000;

/**
 * Take a DOM snapshot optimized for LLM consumption.
 * Uses interactive-only mode to reduce token usage on complex pages.
 * Truncates overly large snapshots to stay within token budgets.
 */
export async function observe(page: IPage): Promise<string> {
  const snapshot = await page.snapshot({
    viewportExpand: 2000,
    interactive: true,
    maxTextLength: 80,
  });
  const raw = typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot);
  if (raw.length <= MAX_SNAPSHOT_LENGTH) return raw;
  // Truncate at a line boundary to avoid partial data
  const truncated = raw.slice(0, MAX_SNAPSHOT_LENGTH);
  const lastNewline = truncated.lastIndexOf('\n');
  return (lastNewline > MAX_SNAPSHOT_LENGTH * 0.7 ? truncated.slice(0, lastNewline) : truncated)
    + '\n\n[... snapshot truncated: page too complex, consider using evaluate() with specific selectors ...]';
}
