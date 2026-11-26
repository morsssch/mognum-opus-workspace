import { PageTitle } from '../../shared/ui';
import { ProjectDashboard } from '../../widgets/project-dashboard';
import { StartHelp } from './StartHelp';

export function HomePage() {
  return (
    <>
      <PageTitle title="Главная" action={<StartHelp />} />
      <ProjectDashboard />
    </>
  );
}
