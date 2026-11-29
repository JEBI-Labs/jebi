import {
  validateBlockDef, blockCreatorParams, blockUserParams, resolveCreatorParams, BlockError,
  type BlockDef, type ParamField,
} from './blocks';
import { CHAIN_MAX_STAGES, CHAIN_MIN_STAGES, type ChainCardParams, type ChainStage } from './types';
import { SEED_BLOCKS } from './blocks.seed';

export interface BlockFilter {
  /** Free text over block id/name/description/category and project name. */
  q?: string;
  category?: string;
  /** Project id or name (case-insensitive). */
  project?: string;
}

/** A block plus its derived forms — what GET /api/registry returns per block. */
export interface BlockInfo extends BlockDef {
  creatorParams: ParamField[];
  userParams: ParamField[];
}

export interface BlockRegistry {
  readonly blocks: readonly BlockDef[];
  get(id: string): BlockDef | undefined;
  search(filter?: BlockFilter): BlockDef[];
}

/** Validates every block (and id uniqueness) up front; throws on the first bad entry. */
export function createBlockRegistry(blocks: readonly BlockDef[]): BlockRegistry {
  const byId = new Map<string, BlockDef>();
  for (const b of blocks) {
    validateBlockDef(b);
    if (byId.has(b.id)) throw new BlockError(`duplicate block id ${b.id}`);
    byId.set(b.id, b);
  }
  const list = [...byId.values()];
  return {
    blocks: list,
    get: (id) => byId.get(id),
    search(filter = {}) {
      const terms = (filter.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
      const category = filter.category?.toLowerCase();
      const project = filter.project?.toLowerCase();
      return list.filter((b) => {
        if (category && b.category !== category) return false;
        if (project && b.project.id.toLowerCase() !== project && b.project.name.toLowerCase() !== project) return false;
        if (!terms.length) return true;
        const hay = [b.id, b.name, b.description, b.category, b.project.name, b.project.id].join(' ').toLowerCase();
        return terms.every((t) => hay.includes(t));
      });
    },
  };
}

export function toBlockInfo(block: BlockDef): BlockInfo {
  return { ...block, creatorParams: blockCreatorParams(block), userParams: blockUserParams(block) };
}

/** The curated registry every JEBI surface uses. */
export const blockRegistry: BlockRegistry = createBlockRegistry(SEED_BLOCKS);

const MAX_STAGE_LABEL = 64;

/**
 * Validates a 'chain' card definition against a registry and returns it normalised for storage.
 * Errors name the stage (1-based): "stage 2: unknown block foo.bar", "stage 1: missing recipient …".
 */
export function resolveChainCard(input: unknown, registry: BlockRegistry = blockRegistry): ChainCardParams {
  const stages = (input as { stages?: unknown } | null)?.stages;
  if (!Array.isArray(stages) || stages.length < CHAIN_MIN_STAGES || stages.length > CHAIN_MAX_STAGES) {
    throw new BlockError(`a card needs ${CHAIN_MIN_STAGES}-${CHAIN_MAX_STAGES} stages`);
  }
  return {
    stages: stages.map((entry, i): ChainStage => {
      const at = `stage ${i + 1}`;
      if (!entry || typeof entry !== 'object') throw new BlockError(`${at}: must be an object`);
      const { blockId, params, label } = entry as { blockId?: unknown; params?: unknown; label?: unknown };
      if (typeof blockId !== 'string' || !blockId) throw new BlockError(`${at}: blockId is required`);
      const block = registry.get(blockId);
      if (!block) throw new BlockError(`${at}: unknown block ${blockId}`);
      let resolved: Record<string, string>;
      try {
        resolved = resolveCreatorParams(block, params);
      } catch (e) {
        throw new BlockError(`${at}: ${(e as Error).message}`);
      }
      const out: ChainStage = { blockId, params: resolved };
      if (label !== undefined && label !== null && label !== '') {
        if (typeof label !== 'string' || label.trim().length > MAX_STAGE_LABEL) {
          throw new BlockError(`${at}: label must be a string of at most ${MAX_STAGE_LABEL} characters`);
        }
        if (label.trim()) out.label = label.trim();
      }
      return out;
    }),
  };
}
