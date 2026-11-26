import { useState } from 'react';
import {
  CategoryLabel,
  categoryKey,
  colorOptions,
  iconOptions,
  taskCategories,
} from '../../entities/task-category';
import { useWorkspaceAction, useWorkspaceView } from '../../entities/workspace';
import { api } from '../../shared/api/client';
import type { CategoryColor, CategoryIcon, TaskCategory } from '../../shared/api/contracts';
import { Button, Field, Select } from '../../shared/ui';
import { useDialog } from '../../shared/ui/Feedback';

function CategoryForm({ options }: { options: TaskCategory[] }) {
  const [selected, setSelected] = useState('');
  const existing = options.find((item) => categoryKey(item.name) === selected);
  const [icon, setIcon] = useState<CategoryIcon>('folder');
  const [color, setColor] = useState<CategoryColor>('neutral');

  return (
    <>
      <Select
        label="Категория"
        name="categoryChoice"
        options={[
          ['', 'Новая категория'],
          ...options.map((item) => [categoryKey(item.name), item.name] as const),
        ]}
        value={selected}
        onChange={(value) => {
          setSelected(value);
          const item = options.find((option) => categoryKey(option.name) === value);
          setIcon(item?.icon ?? 'folder');
          setColor(item?.color ?? 'neutral');
        }}
      />
      {existing ? (
        <input key={selected} type="hidden" name="name" value={existing.name} />
      ) : (
        <Field key="new" name="name" label="Название категории" maxLength={40} />
      )}
      <div className="form-grid">
        <Select name="icon" label="Иконка" options={iconOptions} value={icon} onChange={setIcon} />
        <Select name="color" label="Цвет" options={colorOptions} value={color} onChange={setColor} />
      </div>
      <CategoryLabel category={{ name: existing?.name ?? 'Предпросмотр', icon, color }} />
    </>
  );
}

export function TaskCategoriesButton() {
  const { snapshot } = useWorkspaceView();
  const { show } = useDialog();
  const run = useWorkspaceAction();
  return (
    <Button
      variant="quiet"
      icon="edit"
      iconOnly
      aria-label="Настроить категории"
      title="Настроить категории"
      onClick={() =>
        show({
          title: 'Категории задач',
          children: <CategoryForm options={taskCategories(snapshot)} />,
          submitLabel: 'Сохранить категорию',
          onSubmit: (data) => run(() => api('/task-categories', data), 'Категория сохранена.'),
        })
      }
    />
  );
}
