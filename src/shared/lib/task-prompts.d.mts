import type { Snapshot, Task } from '../api/contracts';
type Repository = Pick<Snapshot, 'repo' | 'base'>;
export function developmentPrompt(
  task: Pick<Task, 'number' | 'title' | 'branch' | 'summary' | 'criteria'>,
  repository: Repository,
): string;
export function reviewPrompt(
  task: Pick<Task, 'number'> & { pr: NonNullable<Task['pr']> },
  repository: Repository,
): string;
