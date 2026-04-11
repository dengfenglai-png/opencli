/**
 * YAML adapter generator — converts recorded wizard steps into a runnable pipeline.
 */

import * as fs from 'node:fs';
import * as path from 'node:path';
import * as os from 'node:os';
import * as yaml from 'js-yaml';
import type { RecordedStep, WizardResult } from './types.js';

/**
 * Generate a YAML pipeline adapter from recorded steps.
 */
export function generateYamlAdapter(
  site: string,
  name: string,
  description: string,
  domain: string,
  steps: RecordedStep[],
): string {
  // Find the first navigate step to determine domain
  const domainFromUrl = (() => {
    for (const s of steps) {
      if (s.kind === 'navigate' && typeof s.params.url === 'string') {
        try { return new URL(s.params.url).hostname; } catch {}
      }
    }
    return domain;
  })();

  // Detect if any args are needed (type steps with user input)
  const args: Record<string, unknown> = {};
  let argIndex = 0;
  const pipeline = steps.map(step => {
    switch (step.kind) {
      case 'navigate':
        return { navigate: step.params.url };

      case 'click':
        if (typeof step.params.selector === 'string') {
          return { click: step.params.selector };
        }
        if (typeof step.params.ref === 'string') {
          return { evaluate: `(function(){ document.querySelector('[data-opencli-ref="${step.params.ref}"]')?.click(); })()` };
        }
        return { click: step.params.selector ?? step.params.ref };

      case 'type': {
        const text = String(step.params.text ?? '');
        // If text looks like a parameter, make it an arg
        const argName = `arg${argIndex}`;
        args[argName] = { type: 'string', required: true, description: step.description };
        argIndex++;
        if (typeof step.params.ref === 'string') {
          return {
            evaluate: `(function(){ const el = document.querySelector('[data-opencli-ref="${step.params.ref}"]'); if(el){el.focus();el.value='${text}';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))} })()`,
          };
        }
        return { evaluate: `(function(){ const el = document.querySelector(${JSON.stringify(step.params.selector)}); if(el){el.focus();el.value='${text}';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))} })()` };
      }

      case 'select': {
        const value = String(step.params.value ?? '');
        const option = String(step.params.option ?? '');
        const argName = `arg${argIndex}`;
        args[argName] = { type: 'string', required: true, description: step.description };
        argIndex++;
        const selector = JSON.stringify(step.params.selector ?? step.params.ref);
        return {
          evaluate: `(function(){ const sel = document.querySelector(${selector}); if(sel){sel.value = '${value}'; sel.dispatchEvent(new Event('change',{bubbles:true}))} })()`,
        };
      }

      case 'press':
        return { evaluate: `(function(){ document.dispatchEvent(new KeyboardEvent('keydown',{key:'${step.params.key}',bubbles:true})); })()` };

      case 'scroll': {
        const dir = step.params.direction ?? 'down';
        const amount = step.params.amount ?? 500;
        return { evaluate: `(function(){ window.scrollBy({top:${dir === 'up' ? '-' : ''}${amount},behavior:'smooth'}); })()` };
      }

      case 'wait': {
        if (step.params.selector) {
          return { wait: { selector: step.params.selector, timeout: 30 } };
        }
        if (step.params.text) {
          return { wait: { text: step.params.text, timeout: 30 } };
        }
        return { wait: step.params.seconds ?? 2 };
      }

      case 'evaluate':
        return { evaluate: String(step.params.code ?? '') };

      default:
        return {};
    }
  }).filter(step => Object.keys(step).length > 0);

  // Build the adapter object
  const adapter: Record<string, unknown> = {
    site,
    name,
    description: description || `${site} ${name} (wizard)`,
    domain: domainFromUrl,
    strategy: 'cookie',
    browser: true,
  };

  if (Object.keys(args).length > 0) {
    adapter.args = args;
  } else {
    adapter.args = [];
  }

  adapter.pipeline = pipeline;

  return yaml.dump(adapter, { sortKeys: false, lineWidth: 200, noRefs: true });
}

/**
 * Save generated adapter and return the result info.
 */
export function saveAdapter(
  site: string,
  name: string,
  description: string,
  domain: string,
  steps: RecordedStep[],
): WizardResult {
  const dir = path.join(os.homedir(), '.opencli', 'clis', site);
  fs.mkdirSync(dir, { recursive: true });
  const filePath = path.join(dir, `${name}.yaml`);
  const yamlContent = generateYamlAdapter(site, name, description, domain, steps);
  fs.writeFileSync(filePath, yamlContent, 'utf-8');

  return { site, name, description, domain, steps, yamlPath: filePath };
}
