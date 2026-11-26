import { useId, useRef, useState } from 'react';
import { priorityLabels } from '../../entities/task';
import { taskCategories } from '../../entities/task-category';
import { useWorkspaceView } from '../../entities/workspace';
import type { Task } from '../../shared/api/contracts';
import { Area, Button, Field, Select } from '../../shared/ui';
import './task-form.css';

const priorities = Object.entries(priorityLabels);

function DueDateField({ defaultValue }: { defaultValue?: string }) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(defaultValue ?? '');
  const hasPicker = typeof HTMLInputElement.prototype.showPicker === 'function';

  function openCalendar() {
    const date = input.current;
    if (!date) return;
    date.focus();
    try {
      date.showPicker();
    } catch {
      // The focused native field remains usable when the browser restricts showPicker.
    }
  }

  return (
    <div className="field">
      <label className="field-label" htmlFor={id}>
        Срок
      </label>
      <div className="task-date-control" data-picker={hasPicker}>
        <input
          id={id}
          ref={input}
          name="due"
          type="date"
          lang="ru"
          value={value}
          onChange={(event) => setValue(event.currentTarget.value)}
        />
        {hasPicker && (
          <Button
            className="task-date-icon"
            variant="quiet"
            iconOnly
            icon="calendar"
            onClick={openCalendar}
            aria-label="Открыть календарь срока"
            title="Открыть календарь"
          />
        )}
        {value && (
          <Button
            variant="quiet"
            iconOnly
            icon="close"
            aria-label="Убрать срок"
            title="Убрать срок"
            onClick={() => {
              setValue('');
              input.current?.focus();
            }}
          />
        )}
      </div>
    </div>
  );
}

interface TaskFormProps {
  task?: Partial<Pick<Task, 'title' | 'summary' | 'criteria' | 'assignee' | 'reviewer' | 'due' | 'priority' | 'tag'>>;
  canManage: boolean;
  people: readonly (readonly [string, string])[];
}

export function TaskForm({ task, canManage, people }: TaskFormProps) {
  const { snapshot } = useWorkspaceView();
  const categoryOptions = taskCategories(snapshot);

  return (
    <div className={canManage ? 'task-form task-form-managed' : 'task-form'}>
      <section className="task-form-section task-form-primary">
        <h3>Задача</h3>
        <Field
          name="title"
          label="Название"
          floatingLabel={false}
          defaultValue={task?.title}
          maxLength={180}
        />
        <div className="task-description-field">
          <Area
            name="summary"
            label="Описание"
            defaultValue={task?.summary}
            required={false}
            rows={4}
            aria-describedby="task-description-hint"
          />
          <p id="task-description-hint" className="field-hint">
            Ссылки можно вставить в описание. Агент получит его целиком.
          </p>
        </div>
        <Area name="criteria" label="Критерии готовности" rows={3} defaultValue={task?.criteria} />
      </section>
      {canManage && (
        <section className="task-form-section task-form-settings">
          <h3>Параметры</h3>
          <Select
            name="assignee"
            label="Исполнитель"
            options={people}
            defaultValue={task?.assignee}
          />
          <div className="task-form-pair">
            <DueDateField defaultValue={task?.due} />
            <Select name="priority" label="Приоритет" options={priorities} defaultValue={task?.priority ?? 'normal'} />
          </div>
          <Select
            name="tag"
            label="Категория"
            defaultValue={
              categoryOptions.find(
                (item) => item.name.toLocaleLowerCase('ru') === task?.tag?.toLocaleLowerCase('ru'),
              )?.name
            }
            options={[
              ['', 'Без категории'],
              ...categoryOptions.map((item) => [item.name, item.name] as const),
            ]}
          />
          <Select name="reviewer" label="Проверяющий" options={people} defaultValue={task?.reviewer} />
        </section>
      )}
    </div>
  );
}
