/**
 * Action executor — maps BrowserAction types to IPage methods.
 *
 * Reuses the existing Page class without modification.
 */

import type { IPage } from '../types.js';
import type { BrowserAction, StepResult } from './types.js';

export async function executeAction(
  page: IPage,
  action: BrowserAction,
): Promise<StepResult> {
  const start = Date.now();

  try {
    switch (action.type) {
      case 'navigate': {
        await page.goto(action.url!);
        await page.wait(2);
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'click': {
        await page.click(action.ref!);
        // Brief settle after click for SPA updates
        await page.wait(0.5);
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'type': {
        await page.click(action.ref!);
        await page.wait(0.3);
        await page.typeText(action.ref!, action.text!);
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'press': {
        await page.pressKey(action.key!);
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'scroll': {
        await page.scroll(action.direction!, action.amount);
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'wait': {
        if (action.selector) {
          await page.wait({ selector: action.selector, timeout: 30 });
        } else if (action.waitForText) {
          await page.wait({ text: action.waitForText, timeout: 30 });
        } else {
          await page.wait(action.seconds ?? 2);
        }
        return makeResult(action, true, null, Date.now() - start);
      }

      case 'evaluate': {
        const result = await page.evaluate(action.text!);
        const dataStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        return makeResult(action, true, dataStr, Date.now() - start);
      }

      case 'extract': {
        // Extract mode: use evaluate to extract data
        const extractCode = action.text || '(() => { return JSON.stringify({ error: "No extraction code provided" }); })()';
        const result = await page.evaluate(extractCode);
        const dataStr = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        return makeResult(action, true, dataStr, Date.now() - start);
      }

      case 'screenshot': {
        const base64 = await page.screenshot();
        return makeResult(action, true, `(screenshot: ${base64.length} chars base64)`, Date.now() - start);
      }

      case 'done': {
        return makeResult(action, true, action.text ?? null, Date.now() - start);
      }

      default:
        return makeResult(action, false, null, Date.now() - start, `Unknown action type: ${action.type}`);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return makeResult(action, false, null, Date.now() - start, msg);
  }
}

function makeResult(
  action: BrowserAction,
  success: boolean,
  data: string | null,
  durationMs: number,
  error?: string,
): StepResult {
  return { action, success, data: data ?? undefined, durationMs, error };
}

/**
 * Format a StepResult as a human-readable string for the LLM observation.
 */
export function formatStepResultForLLM(result: StepResult): string {
  const actionDesc = formatActionDescription(result.action);
  if (result.success) {
    return `Action: ${actionDesc}\nResult: Success${result.data ? `\nData: ${typeof result.data === 'string' ? result.data.slice(0, 2000) : JSON.stringify(result.data)?.slice(0, 2000)}` : ''}`;
  }
  return `Action: ${actionDesc}\nResult: Failed — ${result.error}`;
}

/**
 * Format a BrowserAction as a human-readable description.
 */
export function formatActionDescription(action: BrowserAction): string {
  switch (action.type) {
    case 'navigate': return `navigate(${action.url})`;
    case 'click': return `click([${action.ref}])${action.description ? ` — ${action.description}` : ''}`;
    case 'type': return `type([${action.ref}], "${action.text}")${action.description ? ` — ${action.description}` : ''}`;
    case 'press': return `press(${action.key})`;
    case 'scroll': return `scroll(${action.direction}${action.amount ? `, ${action.amount}px` : ''})`;
    case 'wait':
      if (action.selector) return `wait(selector "${action.selector}")`;
      if (action.waitForText) return `wait(text "${action.waitForText}")`;
      return `wait(${action.seconds ?? 2}s)`;
    case 'evaluate': return `evaluate(${action.text?.slice(0, 100)}...)`;
    case 'extract': return `extract(${action.description ?? action.text?.slice(0, 100) ?? ''})`;
    case 'screenshot': return 'screenshot()';
    case 'done': return 'done()';
    default: return `${action.type}()`;
  }
}
