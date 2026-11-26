import { CodeXml, Folder, Gamepad2, LayoutTemplate, RotateCw, Volume2 } from 'lucide-react';
import type { CategoryColor, CategoryIcon, Snapshot, TaskCategory } from '../../shared/api/contracts';
import './category.css';

const icons = {
  folder: Folder,
  layout: LayoutTemplate,
  sound: Volume2,
  mechanics: CodeXml,
  controls: Gamepad2,
  cycle: RotateCw,
};
export const iconOptions: [CategoryIcon, string][] = [
  ['folder', 'Папка'],
  ['layout', 'Интерфейс'],
  ['sound', 'Звук'],
  ['mechanics', 'Механика'],
  ['controls', 'Управление'],
  ['cycle', 'Цикл'],
];
export const colorOptions: [CategoryColor, string][] = [
  ['neutral', 'Серый'],
  ['violet', 'Фиолетовый'],
  ['aqua', 'Бирюзовый'],
  ['amber', 'Янтарный'],
  ['rose', 'Розовый'],
  ['mint', 'Мятный'],
];
const defaults = new Map<string, [CategoryIcon, CategoryColor]>([
  ['интерфейс', ['layout', 'violet']],
  ['звук', ['sound', 'aqua']],
  ['механики', ['mechanics', 'amber']],
  ['управление', ['controls', 'rose']],
  ['игровой цикл', ['cycle', 'mint']],
]);
export const categoryKey = (name: string) => name.trim().toLocaleLowerCase('ru');
export function taskCategories(snapshot: Pick<Snapshot, 'tasks' | 'taskCategories'>) {
  const entries = new Map(
    (snapshot.taskCategories ?? []).map((category) => [categoryKey(category.name), category]),
  );
  for (const task of snapshot.tasks) {
    const key = categoryKey(task.tag);
    if (key && !entries.has(key)) {
      const [icon, color] = defaults.get(key) ?? ['folder', 'neutral'];
      entries.set(key, { name: task.tag, icon, color });
    }
  }
  return [...entries.values()].sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}
export function CategoryLabel({ category }: { category: TaskCategory }) {
  const Glyph = icons[category.icon] ?? Folder;
  return (
    <span className="task-category" data-color={category.color}>
      <Glyph size={18} aria-hidden="true" />
      {category.name}
    </span>
  );
}
export function TaskCategoryLabel({
  name,
  snapshot,
}: {
  name: string;
  snapshot: Pick<Snapshot, 'tasks' | 'taskCategories'>;
}) {
  if (!name) return null;
  const key = categoryKey(name);
  const category = snapshot.taskCategories?.find((item) => categoryKey(item.name) === key);
  const [icon, color] = defaults.get(key) ?? ['folder', 'neutral'];
  return <CategoryLabel category={category ?? { name, icon, color }} />;
}
