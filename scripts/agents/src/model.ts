import { generateText, streamText, tool, type LanguageModel } from 'ai';
import { getModelWithFallback } from './model-router.js';

/**
 * The model the agents use: the router's current provider (StreamAI, then
 * Gemini). See model-router.ts.
 */
export function getModel(): LanguageModel {
  return getModelWithFallback();
}

export { generateText, streamText, tool };
export { getModelRouter, getModelWithFallback } from './model-router.js';
