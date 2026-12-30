import { getMaxInventoryFood, type AgentState } from '../agents/agent.js';
import {
  MAX_INVENTORY_STONE,
  MAX_INVENTORY_WOOD,
  MAX_TOOLS_PER_AGENT,
  type ToolItem,
} from '../agents/tools.js';
import type { Season } from '../contract.js';

export type TradeGood = 'food' | 'wood' | 'stone' | 'tool';

const BULK_GOODS: readonly ('food' | 'wood' | 'stone')[] = ['food', 'wood', 'stone'];
const BULK_QTYS: readonly number[] = [0.5, 1.0, 1.5];

export interface BarterSwapResult {
  giveA: TradeGood;
  qtyA: number;
  giveB: TradeGood;
  qtyB: number;
  gainA: number;
  gainB: number;
  toolId?: string;
}

export interface BarterContext {
  useLiquidity?: boolean;
}

function baseMarginalUtility(
  agent: AgentState,
  good: TradeGood,
  season: Season
): number {
  switch (good) {
    case 'food':
      return (
        (0.35 + (agent.hunger / 100) * 1.4 + (season === 'winter' ? 0.45 : 0)) /
        (1 + agent.inventoryFood * 0.42)
      );
    case 'wood':
      return (
        (0.35 + (season === 'winter' ? 0.25 : 0) + agent.skills.crafting * 0.45) /
        (1 + agent.inventoryWood * 0.55)
      );
    case 'stone':
      return (
        (0.25 + (agent.tools.length === 0 ? 0.45 : 0.1) + agent.skills.crafting * 0.4) /
        (1 + agent.inventoryStone * 0.65)
      );
    case 'tool':
      return (
        (agent.tools.length === 0 ? 1.1 : 0.35) *
        (0.6 +
          Math.max(
            agent.skills.foraging,
            agent.skills.woodcutting,
            agent.skills.farming
          ))
      );
  }
}

/**
 * Subjective marginal utility. When a liquidity context is supplied, bulk goods
 * gain a bounded indirect-exchange premium learned from local barter friction.
 * Without context this is exactly the Milestone 3 base utility.
 */
export function computeMarginalUtility(
  agent: AgentState,
  good: TradeGood,
  season: Season,
  liquidityCtx?: BarterContext
): number {
  const base = baseMarginalUtility(agent, good, season);
  if (!liquidityCtx || !liquidityCtx.useLiquidity) return base;
  if (good === 'tool') return base;
  const failures = Math.max(0, agent.recentBarterFailures);
  const frictionFactor = failures / (failures + 3);
  const liquidityPremium =
    (agent.goodLiquidity?.[good] ?? 0) * 0.42 * frictionFactor;
  return base + liquidityPremium;
}

export function computeBaseMarginalUtility(
  agent: AgentState,
  good: TradeGood,
  season: Season
): number {
  return baseMarginalUtility(agent, good, season);
}

function getBulkStock(agent: AgentState, good: 'food' | 'wood' | 'stone'): number {
  switch (good) {
    case 'food':
      return agent.inventoryFood;
    case 'wood':
      return agent.inventoryWood;
    case 'stone':
      return agent.inventoryStone;
  }
}

function getBulkCap(agent: AgentState, good: 'food' | 'wood' | 'stone'): number {
  switch (good) {
    case 'food':
      return getMaxInventoryFood(agent);
    case 'wood':
      return MAX_INVENTORY_WOOD;
    case 'stone':
      return MAX_INVENTORY_STONE;
  }
}

function addBulkStock(
  agent: AgentState,
  good: 'food' | 'wood' | 'stone',
  delta: number
): void {
  switch (good) {
    case 'food':
      agent.inventoryFood += delta;
      break;
    case 'wood':
      agent.inventoryWood += delta;
      break;
    case 'stone':
      agent.inventoryStone += delta;
      break;
  }
}

function findTradeableTool(agent: AgentState): ToolItem | null {
  for (const tool of agent.tools) {
    if (tool.durability >= 5) return tool;
  }
  return null;
}

/**
 * Attempts a mutually beneficial bilateral good-for-good exchange between two agents.
 * No global price table or currency is used; swaps execute iff BOTH agents realize
 * strictly positive subjective marginal utility (> 0.05) and respect inventory caps.
 */
export function tryExecuteBilateralBarter(
  a: AgentState,
  b: AgentState,
  season: Season,
  minGain = 0.05,
  context?: BarterContext
): BarterSwapResult | null {
  const mutualMinTrust = Math.min(a.trust[b.id] ?? 0, b.trust[a.id] ?? 0);
  if (mutualMinTrust < -0.2) return null;

  const muA: Record<TradeGood, number> = {
    food: computeMarginalUtility(a, 'food', season, context),
    wood: computeMarginalUtility(a, 'wood', season, context),
    stone: computeMarginalUtility(a, 'stone', season, context),
    tool: computeMarginalUtility(a, 'tool', season, context),
  };
  const muB: Record<TradeGood, number> = {
    food: computeMarginalUtility(b, 'food', season, context),
    wood: computeMarginalUtility(b, 'wood', season, context),
    stone: computeMarginalUtility(b, 'stone', season, context),
    tool: computeMarginalUtility(b, 'tool', season, context),
  };

  let best: BarterSwapResult | null = null;
  let bestScore = -1;

  // 1. Bulk-for-bulk swaps (supports emergent exchange ratios)
  for (const giveA of BULK_GOODS) {
    const haveA = getBulkStock(a, giveA);
    const capB = getBulkCap(b, giveA) - getBulkStock(b, giveA);
    if (haveA < 0.5 || capB < 0.5) continue;

    for (const giveB of BULK_GOODS) {
      if (giveA === giveB) continue;
      const haveB = getBulkStock(b, giveB);
      const capA = getBulkCap(a, giveB) - getBulkStock(a, giveB);
      if (haveB < 0.5 || capA < 0.5) continue;

      for (const qtyA of BULK_QTYS) {
        if (qtyA > haveA || qtyA > capB) continue;
        for (const qtyB of BULK_QTYS) {
          if (qtyB > haveB || qtyB > capA) continue;
          const gainA = muA[giveB] * qtyB - muA[giveA] * qtyA;
          const gainB = muB[giveA] * qtyA - muB[giveB] * qtyB;
          if (gainA > minGain && gainB > minGain) {
            const combined = gainA + gainB;
            if (combined > bestScore) {
              bestScore = combined;
              best = { giveA, qtyA, giveB, qtyB, gainA, gainB };
            }
          }
        }
      }
    }
  }

  // 2. Tool-for-bulk swaps (either A offers tool or B offers tool)
  const toolA = b.tools.length < MAX_TOOLS_PER_AGENT ? findTradeableTool(a) : null;
  if (toolA) {
    for (const giveB of BULK_GOODS) {
      const haveB = getBulkStock(b, giveB);
      const capA = getBulkCap(a, giveB) - getBulkStock(a, giveB);
      for (const qtyB of [1.0, 1.5]) {
        if (qtyB > haveB || qtyB > capA) continue;
        const gainA = muA[giveB] * qtyB - muA.tool;
        const gainB = muB.tool - muB[giveB] * qtyB;
        if (gainA > minGain && gainB > minGain) {
          const combined = gainA + gainB;
          if (combined > bestScore) {
            bestScore = combined;
            best = {
              giveA: 'tool',
              qtyA: 1,
              giveB,
              qtyB,
              gainA,
              gainB,
              toolId: toolA.id,
            };
          }
        }
      }
    }
  }

  const toolB = a.tools.length < MAX_TOOLS_PER_AGENT ? findTradeableTool(b) : null;
  if (toolB) {
    for (const giveA of BULK_GOODS) {
      const haveA = getBulkStock(a, giveA);
      const capB = getBulkCap(b, giveA) - getBulkStock(b, giveA);
      for (const qtyA of [1.0, 1.5]) {
        if (qtyA > haveA || qtyA > capB) continue;
        const gainA = muA.tool - muA[giveA] * qtyA;
        const gainB = muB[giveA] * qtyA - muB.tool;
        if (gainA > minGain && gainB > minGain) {
          const combined = gainA + gainB;
          if (combined > bestScore) {
            bestScore = combined;
            best = {
              giveA,
              qtyA,
              giveB: 'tool',
              qtyB: 1,
              gainA,
              gainB,
              toolId: toolB.id,
            };
          }
        }
      }
    }
  }

  if (!best) return null;

  // Execute atomic transfer (exact conservation, zero duplication)
  if (best.giveA === 'tool' && best.giveB !== 'tool' && best.toolId) {
    const idx = a.tools.findIndex((t) => t.id === best!.toolId);
    if (idx === -1) return null;
    const [movedTool] = a.tools.splice(idx, 1);
    if (!movedTool) return null;
    b.tools.push(movedTool);
    addBulkStock(b, best.giveB, -best.qtyB);
    addBulkStock(a, best.giveB, best.qtyB);
  } else if (best.giveB === 'tool' && best.giveA !== 'tool' && best.toolId) {
    const idx = b.tools.findIndex((t) => t.id === best!.toolId);
    if (idx === -1) return null;
    const [movedTool] = b.tools.splice(idx, 1);
    if (!movedTool) return null;
    a.tools.push(movedTool);
    addBulkStock(a, best.giveA, -best.qtyA);
    addBulkStock(b, best.giveA, best.qtyA);
  } else if (best.giveA !== 'tool' && best.giveB !== 'tool') {
    addBulkStock(a, best.giveA, -best.qtyA);
    addBulkStock(b, best.giveA, best.qtyA);
    addBulkStock(b, best.giveB, -best.qtyB);
    addBulkStock(a, best.giveB, best.qtyB);
  } else {
    return null;
  }

  return best;
}
