// Shared by the tree editor's components: the mutations, the tree index, and `run`,
// which performs one action and shows any failure in the tree's single error alert.
import type { Syllabus, Unit } from '@ai-tutor/contracts';
import { createContext, use } from 'react';
import type { useSyllabusActions } from '../academics/api';
import type { Placement } from './treeIndex';

export type TreeContextValue = {
  subjectId: string;
  syllabus: Syllabus;
  units: Pick<Unit, 'id' | 'unitNumber' | 'title'>[];
  index: Map<string, Placement>;
  actions: ReturnType<typeof useSyllabusActions>;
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
