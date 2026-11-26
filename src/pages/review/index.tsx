import { DisclosureSummary, Empty, PageTitle } from '../../shared/ui/index';
import { canReviewTask } from '../../entities/task/index';
import { useWorkspaceView } from '../../entities/workspace/index';
import { ReviewEntry } from '../../widgets/review-entry';
import './review.css';

export function ReviewPage() {
  const { snapshot } = useWorkspaceView();
  const tasks = snapshot.tasks.filter((t) => !t.archivedAt && !!t.reviewRef &&
    ['review', 'checks', 'approved', 'stale', 'incident', 'changes', 'closed', 'behind'].includes(t.status),
  );
  const ready = tasks.filter((t) => t.status === 'review' && canReviewTask(t, snapshot.user));
  const mergeable = tasks.filter((t) => t.status === 'approved');
  const rest = tasks.filter((t) => !ready.includes(t) && !mergeable.includes(t));
  return (
    <>
      <PageTitle
        title="Ревью"
        summary="Откройте карточку, чтобы узнать, кто проверяет работу и что делать дальше."
      />
      <div className="review-sections">
        <section className="review-ready">
          <h2>Можно проверить сейчас</h2>
          <div className="review-cards">
            {ready.length ? (
              ready.map((t) => <ReviewEntry task={t} key={t.id} />)
            ) : (
              <Empty>У вас нет задач, которые ждут вашего решения.</Empty>
            )}
          </div>
        </section>
        {!!mergeable.length && (
          <section>
            <h2>Ожидают слияния</h2>
            <div className="review-cards">
              {mergeable.map((t) => <ReviewEntry task={t} key={t.id} />)}
            </div>
          </section>
        )}
        {!!rest.length && (
          <details className="details review-other">
            <DisclosureSummary>Остальные задачи и статусы — {rest.length}</DisclosureSummary>
            <div className="review-cards">
              {rest.map((t) => (
                <ReviewEntry task={t} key={t.id} />
              ))}
            </div>
          </details>
        )}
      </div>
    </>
  );
}
