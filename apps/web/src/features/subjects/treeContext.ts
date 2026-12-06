// Shared by the tree editor's components: the mutations, the tree index, and `run`,
// which performs one action and shows any failure in the tree's single error alert.
import type {
  CreateTopicRequest,
  CreateUnitRequest,
  Syllabus,
  Unit,
  UpdateTopicRequest,
  UpdateUnitRequest,
} from '@ai-tutor/contracts';
import { createContext, use } from 'react';
import type { Placement } from './treeIndex';

type Action<Vars> = { mutateAsync: (vars: Vars) => Promise<unknown> };

/**
 * What the editor's buttons do. On a saved syllabus these are API mutations
 * (useSyllabusActions); while reviewing a draft they change a local copy (draftTree.ts).
 */
export type TreeActions = {
  createUnit: Action<CreateUnitRequest>;
  updateUnit: Action<{ id: string; body: UpdateUnitRequest }>;
  deleteUnit: Action<string>;
  createTopic: Action<CreateTopicRequest>;
  updateTopic: Action<{ id: string; body: UpdateTopicRequest }>;
  deleteTopic: Action<string>;
  reorder: Action<string[]>;
};

export type TreeContextValue = {
  subjectId: string;
  syllabus: Syllabus;
  units: Pick<Unit, 'id' | 'unitNumber' | 'title'>[];
  index: Map<string, Placement>;
  actions: TreeActions;
  /** A draft under review: nothing is saved yet, so saved-only parts (prerequisites) are hidden. */
  draft: boolean;
  /** Runs an action; on failure shows its message and returns false. */
  run: (action: () => Promise<unknown>) => Promise<boolean>;
  highlightedId: string | null;
};

export const TreeContext = createContext<TreeContextValue | null>(null);

export function useTree(): TreeContextValue {
  const value = use(TreeContext);
  if (!value) throw new Error('useTree() must be used inside <TopicTree>');
  return value;
}
