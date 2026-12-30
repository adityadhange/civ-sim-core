export const MAX_INVENTORY_WOOD = 6.0;
export const MAX_INVENTORY_STONE = 4.0;
export const MAX_TOOLS_PER_AGENT = 3;

export type ToolKind = 'foraging_stick' | 'stone_blade' | 'digging_hoe';

export interface ToolItem {
  id: string;
  kind: ToolKind;
  durability: number;
  maxDurability: number;
  woodCost: number;
  stoneCost: number;
}

export interface ToolRecipe {
  woodCost: number;
  stoneCost: number;
  maxDurability: number;
}

export const TOOL_RECIPES: Record<ToolKind, ToolRecipe> = {
  foraging_stick: {
    woodCost: 1.0,
    stoneCost: 0.0,
    maxDurability: 20,
  },
  stone_blade: {
    woodCost: 0.8,
    stoneCost: 0.8,
    maxDurability: 35,
  },
  digging_hoe: {
    woodCost: 1.0,
    stoneCost: 0.6,
    maxDurability: 30,
  },
};

export function canCraftTool(
  inventoryWood: number,
  inventoryStone: number,
  tools: readonly ToolItem[],
  kind: ToolKind
): boolean {
  if (tools.length >= MAX_TOOLS_PER_AGENT) return false;
  const recipe = TOOL_RECIPES[kind];
  return inventoryWood >= recipe.woodCost && inventoryStone >= recipe.stoneCost;
}

export function craftToolItem(id: string, kind: ToolKind): ToolItem {
  const recipe = TOOL_RECIPES[kind];
  return {
    id,
    kind,
    durability: recipe.maxDurability,
    maxDurability: recipe.maxDurability,
    woodCost: recipe.woodCost,
    stoneCost: recipe.stoneCost,
  };
}

export function findBestToolFor(
  tools: readonly ToolItem[],
  kinds: readonly ToolKind[]
): ToolItem | null {
  let best: ToolItem | null = null;
  for (const tool of tools) {
    if (!kinds.includes(tool.kind) || tool.durability <= 0) continue;
    if (!best || tool.durability > best.durability) {
      best = tool;
    }
  }
  return best;
}

export function applyToolWear(
  tools: ToolItem[],
  tool: ToolItem,
  craftingSkill: number
): { broke: boolean; brokenTool?: ToolItem } {
  const safeSkill = Number.isFinite(craftingSkill) ? craftingSkill : 0;
  const rawWear = 0.16 * (1 - safeSkill * 0.35);
  const wear = Math.max(0.10, Math.min(0.25, Number.isFinite(rawWear) ? rawWear : 0.16));
  tool.durability -= wear;

  if (tool.durability <= 0) {
    tool.durability = 0;
    const idx = tools.findIndex((t) => t.id === tool.id);
    if (idx !== -1) {
      tools.splice(idx, 1);
    }
    return { broke: true, brokenTool: tool };
  }
  return { broke: false };
}

export function computeAvgToolDurability(tools: readonly ToolItem[]): number {
  if (tools.length === 0) return 0;
  let ratioSum = 0;
  for (const tool of tools) {
    ratioSum += tool.maxDurability > 0 ? Math.max(0, Math.min(1, tool.durability / tool.maxDurability)) : 0;
  }
  return Number((ratioSum / tools.length).toFixed(3));
}
