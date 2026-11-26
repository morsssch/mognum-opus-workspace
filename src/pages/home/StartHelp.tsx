import { ActionLink, Button } from '../../shared/ui';
import { useDialog } from '../../shared/ui/Feedback';

export function StartHelp() {
  const { show, close } = useDialog();
  const open = () =>
    show({
      title: 'Как начать работу',
      children: (
        <>
          <ol className="start-guide">
            <li>
              <strong>Возьмите задачу</strong>
              <p>Откройте свободную карточку и прочитайте критерии. Нажмите «Взять задачу».</p>
            </li>
            <li>
              <strong>Передайте задачу агенту</strong>
              <p>Подключите агента, откройте новый чат и вставьте промпт из карточки.</p>
            </li>
            <li>
              <strong>Проверьте результат</strong>
              <p>Запустите игру по инструкции агента, пройдите критерии и нажмите «Передать на ревью».</p>
            </li>
          </ol>
          <div className="actions">
            <ActionLink variant="primary" href="#connect" onClick={close}>
              Подключить агента
            </ActionLink>
          </div>
        </>
      ),
    });
  return (
    <Button variant="quiet" onClick={open}>
      Как начать
    </Button>
  );
}
