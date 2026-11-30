import { useTaskWorkflow } from '../../features/task-workflow';
import { useWorkspaceView } from '../../entities/workspace';
import { projectDashboard } from './model';
import { CurrentWork } from './ui/CurrentWork';
import { Progress } from './ui/Progress';
import { Queues } from './ui/Queues';
import { Release } from './ui/Release';
import { Documents } from './ui/Documents';
import { Laboratories } from './ui/Laboratories';
import './dashboard.css';

export function ProjectDashboard() {
  const { snapshot, repoUrl } = useWorkspaceView();
  const { newTask } = useTaskWorkflow();
  const model = projectDashboard(snapshot);
  return (
    <div className="project-dashboard">
      <div className="dashboard-column">
        {(model.current || !model.total) && (
          <CurrentWork model={model} onCreate={newTask} />
        )}
        <Queues model={model} />
        {snapshot.labs?.length > 0 && <Laboratories labs={snapshot.labs} releaseAt={snapshot.releaseAt} />}
      </div>
      <div className="dashboard-column">
        <Progress model={model} />
        <Release model={model} repoUrl={repoUrl} demo={snapshot.demo} base={snapshot.base} />
        <Documents documents={model.recentDocs} />
      </div>
    </div>
  );
}
