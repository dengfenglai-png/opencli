/**
 * Observer — takes DOM snapshots after each action for LLM feedback.
 */

import type { IPage } from '../types.js';

/**
 * Take a DOM snapshot optimized for LLM consumption.
 * Uses interactive-only mode to reduce token usage.
 */
export async function observe(page: IPage): Promise<string> {
  const snapshot = await page.snapshot({
    viewportExpand: 2000,
    interactive: false,
    maxTextLength: 100,
  });
  return typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot);
}
