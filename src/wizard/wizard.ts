/**
 * Interactive wizard — guides users step-by-step through browser operations.
 *
 * Flow:
 *   1. Navigate to URL
 *   2. Show DOM snapshot with element indices
 *   3. User picks an action (click/type/select/wait/scroll/evaluate/done)
 *   4. Execute action, show new snapshot
 *   5. Repeat until done
 *   6. Generate YAML adapter
 *
 * Zero tokens, purely interactive.
 */

import * as readline from 'node:readline';
import chalk from 'chalk';
import type { IPage } from '../types.js';
import type { RecordedStep, StepKind, WizardResult } from './types.js';
import { saveAdapter, generateYamlAdapter } from './generator.js';

interface WizardOptions {
  page: IPage;
  url: string;
  site?: string;
  verbose?: boolean;
}

/**
 * Create a readline interface for user input.
 */
function createRL(): readline.Interface {
  return readline.createInterface({ input: process.stdin, output: process.stdout });
}

/**
 * Prompt user for a line of input.
 */
function ask(rl: readline.Interface, prompt: string): Promise<string> {
  return new Promise(resolve => {
    rl.question(prompt, answer => resolve(answer.trim()));
  });
}

/**
 * Print the action menu.
 */
function printMenu(): void {
  console.log(chalk.bold('\n  Available actions:'));
  console.log('    click [N]           Click element by index');
  console.log('    type [N] "text"     Type text into element');
  console.log('    select [N] "val"   Select dropdown option by value');
  console.log('    scroll [up|down]   Scroll the page');
  console.log('    wait [N]           Wait N seconds (default: 2)');
  console.log('    wait-selector "X"  Wait until CSS selector appears');
  console.log('    wait-text "X"       Wait until text appears');
  console.log('    eval "JS code"     Execute custom JavaScript');
  console.log('    undo               Remove last step');
  console.log('    done               Finish and generate adapter');
  console.log('    quit               Exit without saving');
}

/**
 * Print current recorded steps.
 */
function printSteps(steps: RecordedStep[]): void {
  if (steps.length === 0) {
    console.log(chalk.dim('  (no steps recorded yet)'));
    return;
  }
  console.log(chalk.bold('\n  Recorded steps:'));
  for (let i = 0; i < steps.length; i++) {
    const s = steps[i];
    console.log(`    ${chalk.cyan(`${i + 1}.`)} ${chalk.white(s.description)}${chalk.dim(` [${s.kind}]`)}`);
  }
}

/**
 * Show a compact snapshot — only interactive elements with indices.
 */
async function showSnapshot(page: IPage): Promise<void> {
  console.log(chalk.dim('  Loading page state…'));
  const snapshot = await page.snapshot({ viewportExpand: 2000, interactive: true, maxTextLength: 80 });
  const text = typeof snapshot === 'string' ? snapshot : JSON.stringify(snapshot);
  // Show first 60 lines max to avoid overwhelming the terminal
  const lines = text.split('\n').slice(0, 60);
  for (const line of lines) {
    console.log('  ' + line);
  }
  if (text.split('\n').length > 60) {
    console.log(chalk.dim(`  … (${text.split('\n').length - 60} more lines, use "eval" for custom queries)`));
  }
}

/**
 * Parse user input into an action.
 * Returns null if input is invalid, or a special command string.
 */
function parseAction(input: string): { action: string; params: Record<string, unknown> } | null {
  if (!input) return null;

  // Commands without params
  if (input === 'done' || input === 'quit' || input === 'undo') {
    return { action: input, params: {} };
  }

  // click [N]
  const clickMatch = input.match(/^click\s+(\d+)\s*$/);
  if (clickMatch) return { action: 'click', params: { ref: clickMatch[1] } };

  // click "selector"
  const clickSelMatch = input.match(/^click\s+"([^"]+)"\s*$/);
  if (clickSelMatch) return { action: 'click', params: { selector: clickSelMatch[1] } };

  // type [N] "text"
  const typeMatch = input.match(/^type\s+(\d+)\s+"([^"]*)"\s*$/);
  if (typeMatch) return { action: 'type', params: { ref: typeMatch[1], text: typeMatch[2] } };

  // select [N] "value"
  const selectMatch = input.match(/^select\s+(\d+)\s+"([^"]*)"\s*$/);
  if (selectMatch) return { action: 'select', params: { ref: selectMatch[1], value: selectMatch[2] } };

  // scroll up/down
  const scrollMatch = input.match(/^scroll\s+(up|down)\s*$/);
  if (scrollMatch) return { action: 'scroll', params: { direction: scrollMatch[1] } };

  // wait [N]
  const waitMatch = input.match(/^wait\s+(\d+)\s*$/);
  if (waitMatch) return { action: 'wait', params: { seconds: parseInt(waitMatch[1], 10) } };

  // wait-selector "X"
  const waitSelMatch = input.match(/^wait-selector\s+"([^"]+)"\s*$/);
  if (waitSelMatch) return { action: 'wait', params: { selector: waitSelMatch[1] } };

  // wait-text "X"
  const waitTextMatch = input.match(/^wait-text\s+"([^"]+)"\s*$/);
  if (waitTextMatch) return { action: 'wait', params: { text: waitTextMatch[1] } };

  // eval "code"
  const evalMatch = input.match(/^eval\s+"(.+)"\s*$/);
  if (evalMatch) return { action: 'evaluate', params: { code: evalMatch[1] } };

  return null;
}

/**
 * Execute a parsed action on the page.
 */
async function executeAction(page: IPage, action: string, params: Record<string, unknown>): Promise<string> {
  try {
    switch (action) {
      case 'click': {
        if (params.ref) {
          await page.click(String(params.ref));
          await page.wait(0.5);
          return `Clicked element [${params.ref}]`;
        }
        if (params.selector) {
          await page.evaluate(`document.querySelector(${JSON.stringify(params.selector)})?.click()`);
          await page.wait(0.5);
          return `Clicked ${params.selector}`;
        }
        return 'Missing ref or selector';
      }

      case 'type': {
        const ref = String(params.ref);
        await page.click(ref);
        await page.wait(0.3);
        await page.typeText(ref, String(params.text));
        return `Typed "${params.text}" into [${ref}]`;
      }

      case 'select': {
        const ref = String(params.ref);
        const value = String(params.value);
        await page.evaluate(`
          (function() {
            const el = document.querySelector('[data-opencli-ref="${ref}"]');
            if (el && el.tagName === 'SELECT') {
              el.value = '${value}';
              el.dispatchEvent(new Event('change', {bubbles: true}));
              return 'selected';
            }
            return 'not a select element';
          })()
        `);
        return `Selected "${value}" in [${ref}]`;
      }

      case 'scroll': {
        await page.scroll(String(params.direction ?? 'down'), 500);
        return `Scrolled ${params.direction}`;
      }

      case 'wait': {
        if (params.selector) {
          await page.wait({ selector: String(params.selector), timeout: 30 });
          return `Waited for selector "${params.selector}"`;
        }
        if (params.text) {
          await page.wait({ text: String(params.text), timeout: 30 });
          return `Waited for text "${params.text}"`;
        }
        const seconds = Number(params.seconds) || 2;
        await page.wait(seconds);
        return `Waited ${seconds}s`;
      }

      case 'evaluate': {
        const result = await page.evaluate(String(params.code));
        const str = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
        return `Result: ${str.slice(0, 200)}${str.length > 200 ? '…' : ''}`;
      }

      default:
        return `Unknown action: ${action}`;
    }
  } catch (err) {
    return `Error: ${err instanceof Error ? err.message : String(err)}`;
  }
}

/**
 * Convert a parsed action + params into a RecordedStep.
 */
function toRecordedStep(action: string, params: Record<string, unknown>): RecordedStep {
  switch (action) {
    case 'click':
      return { kind: 'click', description: `Click ${params.ref ? `[${params.ref}]` : params.selector}`, params };
    case 'type':
      return { kind: 'type', description: `Type "${params.text}" into [${params.ref}]`, params };
    case 'select':
      return { kind: 'select', description: `Select "${params.value}" in [${params.ref}]`, params };
    case 'scroll':
      return { kind: 'scroll', description: `Scroll ${params.direction}`, params };
    case 'wait':
      if (params.selector) return { kind: 'wait', description: `Wait for selector "${params.selector}"`, params };
      if (params.text) return { kind: 'wait', description: `Wait for text "${params.text}"`, params };
      return { kind: 'wait', description: `Wait ${params.seconds}s`, params };
    case 'evaluate':
      return { kind: 'evaluate', description: `Evaluate JS`, params };
    default:
      return { kind: 'evaluate' as StepKind, description: action, params };
  }
}

/**
 * Run the interactive wizard.
 */
export async function runWizard(opts: WizardOptions): Promise<WizardResult | null> {
  const { page, url, verbose } = opts;
  const steps: RecordedStep[] = [];
  const rl = createRL();

  // Infer site from URL
  const site = opts.site ?? (() => {
    try { return new URL(url).hostname.replace(/^www\./, '').split('.')[0]; } catch { return 'site'; }
  })();

  console.log();
  console.log(chalk.bold.cyan('  ╔══════════════════════════════════════╗'));
  console.log(chalk.bold.cyan('  ║') + chalk.bold('        opencli wizard               ') + chalk.bold.cyan('║'));
  console.log(chalk.bold.cyan('  ║') + chalk.dim('  Interactive adapter builder         ') + chalk.bold.cyan('║'));
  console.log(chalk.bold.cyan('  ╚══════════════════════════════════════╝'));
  console.log();
  console.log(chalk.dim(`  URL:  ${url}`));
  console.log(chalk.dim(`  Site: ${site}`));
  console.log();

  // Step 0: Navigate
  console.log(chalk.dim('  Navigating to URL…'));
  await page.goto(url);
  await page.wait(2);

  // Show initial snapshot
  await showSnapshot(page);

  // Main loop
  while (true) {
    printMenu();
    printSteps(steps);

    const input = await ask(rl, chalk.bold('\n  > '));

    // Empty input → just show snapshot
    if (!input) {
      await showSnapshot(page);
      continue;
    }

    const parsed = parseAction(input);
    if (!parsed) {
      console.log(chalk.red('  Invalid command. Type click/select/type/scroll/wait/eval/done.'));
      console.log(chalk.dim('  Tip: use the [N] indices from the snapshot above.'));
      continue;
    }

    // Handle special commands
    if (parsed.action === 'quit') {
      console.log(chalk.dim('\n  Exited without saving.'));
      rl.close();
      return null;
    }

    if (parsed.action === 'undo') {
      if (steps.length === 0) {
        console.log(chalk.dim('  Nothing to undo.'));
        continue;
      }
      const removed = steps.pop()!;
      console.log(chalk.yellow(`  Undid: ${removed.description}`));
      continue;
    }

    if (parsed.action === 'done') {
      console.log(chalk.green('\n  Finishing wizard…'));
      break;
    }

    // Execute the action
    const result = await executeAction(page, parsed.action, parsed.params);
    console.log(verbose ? chalk.dim(`  → ${result}`) : '');

    // Check if action succeeded
    if (result.startsWith('Error:')) {
      console.log(chalk.red(`  ${result}`));
      console.log(chalk.dim('  Step not recorded. Try a different approach.'));
      continue;
    }

    // Record the step
    const step = toRecordedStep(parsed.action, parsed.params);
    steps.push(step);
    console.log(chalk.green(`  ✓ Step ${steps.length}: ${step.description}`));

    // Show new snapshot
    await page.wait(0.5);
    await showSnapshot(page);
  }

  // Gather metadata
  console.log();
  const name = await ask(rl, chalk.bold('  Command name: ') + chalk.dim('(e.g. search, login, submit) '));
  if (!name) { console.log(chalk.red('  Cancelled.')); rl.close(); return null; }

  const description = await ask(rl, chalk.bold('  Description: ') + chalk.dim('(optional) '));
  const finalName = name.replace(/[^a-zA-Z0-9_-]/g, '-').toLowerCase();

  // Generate adapter
  console.log(chalk.dim('\n  Generating YAML adapter…'));
  const result = saveAdapter(site, finalName, description || '', '', steps);

  console.log();
  console.log(chalk.bold.cyan('  ╔══════════════════════════════════════╗'));
  console.log(chalk.bold.cyan('  ║') + chalk.bold.green('  Adapter generated successfully!   ') + chalk.bold.cyan('║'));
  console.log(chalk.bold.cyan('  ╚══════════════════════════════════════╝'));
  console.log();
  console.log(chalk.dim(`  File: ${result.yamlPath}`));
  console.log(chalk.dim(`  Steps: ${result.steps.length}`));
  console.log();
  console.log(chalk.bold('  Preview:'));
  console.log(chalk.dim('  ─────────────────────────────────────────'));
  const yamlContent = generateYamlAdapter(site, finalName, description || '', '', steps);
  console.log(yamlContent);
  console.log(chalk.dim('  ─────────────────────────────────────────'));
  console.log();
  console.log(chalk.bold('  Usage:'));
  console.log(chalk.cyan(`    opencli ${site} ${finalName}`));
  console.log();

  rl.close();
  return result;
}
