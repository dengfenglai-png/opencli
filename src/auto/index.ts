/**
 * Barrel export for the `opencli auto` module.
 */

export { runAuto, runAutoPlan, createInteractiveCallback } from './engine.js';
export { loadAutoConfig, getApiKey } from './config.js';
export type { AutoConfig, AutoResult, OutputFormat } from './types.js';
