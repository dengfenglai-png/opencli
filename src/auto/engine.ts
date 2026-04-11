/**
 * Main RPA engine — plan → execute → observe → replan loop.
 *
 * This is the core of the `opencli auto` command. It:
 * 1. Builds a system prompt from the task
 * 2. Takes a DOM snapshot as initial observation
 * 3. Asks the LLM for the next action(s) via tool calls
 * 4. Executes each action via the Page class
 * 5. Takes a new snapshot and feeds it back to the LLM
 * 6. Repeats until the LLM calls `done` or limits are reached
 */

import * as readline from 'node:readline';
import type { IPage } from '../types.js';
import type { AutoConfig, AutoResult, LLMMessage, LLMToolCall } from './types.js';
import { createLLMClient } from './llm-client.js';
import { buildSystemPrompt, getToolDefinitions, formatInitialObservation, formatStepObservation, buildPlanOnlyPrompt } from './prompts.js';
import { executeAction, formatStepResultForLLM, formatActionDescription } from './executor.js';
import { observe } from './observer.js';

/**
 * Run the RPA engine — executes a natural language task autonomously.
 */
export async function runAuto(
  task: string,
  page: IPage,
  config: AutoConfig,
  onStep?: (stepNum: number, action: string) => Promise<boolean>,
): Promise<AutoResult> {
  const llm = await createLLMClient(config);
  const tools = getToolDefinitions();
  const messages: LLMMessage[] = [{ role: 'system', content: buildSystemPrompt(task) }];
  const steps: AutoResult['steps'] = [];
  let totalTokens = { input: 0, output: 0 };
  const startTime = Date.now();
  let consecutiveFailures = 0;

  // Initial snapshot
  let snapshot: string;
  try {
    snapshot = await observe(page);
  } catch {
    snapshot = '(No page loaded — start by navigating to a URL)';
  }

  // First observation
  messages.push({ role: 'user', content: formatInitialObservation(task, snapshot) });

  // Main loop
  while (steps.length < config.maxSteps) {
    // Check timeout
    if ((Date.now() - startTime) / 1000 >= config.timeout) {
      return { success: false, steps, totalTokens, durationMs: Date.now() - startTime, error: 'Timeout reached' };
    }

    // Check token budget
    if (totalTokens.input + totalTokens.output >= config.maxTokens) {
      return { success: false, steps, totalTokens, durationMs: Date.now() - startTime, error: 'Token budget exhausted' };
    }

    // Ask LLM for next action
    let response;
    try {
      response = await llm.chat(messages, tools);
    } catch (err) {
      return {
        success: false, steps, totalTokens, durationMs: Date.now() - startTime,
        error: `LLM error: ${err instanceof Error ? err.message : String(err)}`,
      };
    }
    totalTokens.input += response.usage.inputTokens;
    totalTokens.output += response.usage.outputTokens;

    // Add assistant response to history
    messages.push({ role: 'assistant', content: response.content, toolCalls: response.toolCalls });

    // No tool calls → LLM stopped without calling done
    if (response.toolCalls.length === 0) {
      return {
        success: false, steps, totalTokens, durationMs: Date.now() - startTime,
        error: response.content || 'LLM stopped without completing the task',
      };
    }

    // Process tool calls
    let lastResultData: string | undefined;
    for (const toolCall of response.toolCalls) {
      // Check for done
      if (toolCall.name === 'done') {
        const dataStr = toolCall.arguments.data as string | undefined;
        const summary = toolCall.arguments.summary as string | undefined;
        let parsedData: unknown;
        if (dataStr) {
          try { parsedData = JSON.parse(dataStr); } catch { parsedData = dataStr; }
        }
        return {
          success: true,
          data: parsedData ?? summary,
          steps,
          totalTokens,
          durationMs: Date.now() - startTime,
        };
      }

      // Parse action from tool call
      const action = toolCallToAction(toolCall);
      const actionDesc = formatActionDescription(action);

      // Interactive mode: ask for confirmation
      if (onStep) {
        const approved = await onStep(steps.length + 1, actionDesc);
        if (!approved) {
          // User skipped this action
          messages.push({
            role: 'user',
            toolResults: [{ toolCallId: toolCall.id, content: 'Skipped by user. Proceed with the next action or call done().' }],
          });
          continue;
        }
      }

      // Execute action
      if (config.verbose) {
        process.stderr.write(`  [${steps.length + 1}/${config.maxSteps}] ${actionDesc}\n`);
      }

      const result = await executeAction(page, action);
      steps.push(result);

      // Format result for LLM
      const resultStr = formatStepResultForLLM(result);
      messages.push({
        role: 'user',
        toolResults: [{ toolCallId: toolCall.id, content: resultStr }],
      });

      // Track data from evaluate/extract for passing along
      if (result.success && result.data) {
        lastResultData = typeof result.data === 'string' ? result.data : JSON.stringify(result.data);
      }

      // Track consecutive failures
      if (result.success) {
        consecutiveFailures = 0;
      } else {
        consecutiveFailures++;
        if (consecutiveFailures >= 3) {
          return {
            success: false, steps, totalTokens, durationMs: Date.now() - startTime,
            error: `Too many consecutive failures (3). Last error: ${result.error}`,
          };
        }
      }
    }

    // Take snapshot after all actions in this turn
    try {
      snapshot = await observe(page);
    } catch {
      snapshot = '(Could not take snapshot)';
    }

    // Add observation
    const lastActionDesc = formatActionDescription(steps[steps.length - 1].action);
    messages.push({
      role: 'user',
      content: formatStepObservation(task, snapshot, lastActionDesc, steps[steps.length - 1].success, lastResultData),
    });
  }

  return {
    success: false, steps, totalTokens, durationMs: Date.now() - startTime,
    error: `Max steps (${config.maxSteps}) reached without completion`,
  };
}

/**
 * Plan-only mode — ask the LLM to generate a plan without executing.
 */
export async function runAutoPlan(
  task: string,
  page: IPage | null,
  config: AutoConfig,
): Promise<string> {
  const llm = await createLLMClient(config);

  let snapshot: string | undefined;
  if (page) {
    try { snapshot = await observe(page); } catch { /* no snapshot */ }
  }

  const messages = buildPlanOnlyPrompt(task, snapshot);
  const response = await llm.chat(messages, []);
  return response.content;
}

// ── Helpers ───────────────────────────────────────────────────────────

function toolCallToAction(toolCall: LLMToolCall) {
  const args = toolCall.arguments;
  switch (toolCall.name) {
    case 'navigate':
      return { type: 'navigate' as const, url: args.url as string, description: args.description as string };
    case 'click':
      return { type: 'click' as const, ref: args.ref as string, description: args.description as string };
    case 'type':
      return { type: 'type' as const, ref: args.ref as string, text: args.text as string, description: args.description as string };
    case 'press':
      return { type: 'press' as const, key: args.key as string, description: args.description as string };
    case 'scroll':
      return { type: 'scroll' as const, direction: (args.direction as 'up' | 'down') ?? 'down', amount: args.amount as number | undefined, description: args.description as string };
    case 'wait':
      return { type: 'wait' as const, seconds: args.seconds as number | undefined, selector: args.selector as string | undefined, waitForText: args.waitForText as string | undefined, description: args.description as string };
    case 'evaluate':
      return { type: 'evaluate' as const, text: args.code as string, description: args.description as string };
    case 'screenshot':
      return { type: 'screenshot' as const, description: args.description as string };
    default:
      // Unknown tool — treat as evaluate with the raw args
      return { type: 'evaluate' as const, text: JSON.stringify(args), description: `Unknown tool: ${toolCall.name}` };
  }
}

/**
 * Create an interactive step callback that prompts the user for confirmation.
 */
export function createInteractiveCallback(): (stepNum: number, action: string) => Promise<boolean> {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return async (stepNum: number, action: string): Promise<boolean> => {
    return new Promise<boolean>((resolve) => {
      rl.question(`  [Step ${stepNum}] ${action}\n  Execute? (Enter=y, s=skip, q=quit) `, (answer) => {
        const trimmed = answer.trim().toLowerCase();
        if (trimmed === 'q' || trimmed === 'quit' || trimmed === 'exit') {
          rl.close();
          process.exitCode = 0;
          process.exit(0);
        }
        resolve(trimmed !== 's' && trimmed !== 'skip');
      });
    });
  };
}
