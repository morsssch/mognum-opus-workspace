export const mcpGuidePath = '/guides/mcp.md';

function taskPrompt(instruction, origin) {
  return [
    instruction,
    'Сначала прочитай AGENTS.md в корне репозитория проекта.',
    `Гайд по MCP рабочего пространства: MCP.md в репозитории или ${origin}${mcpGuidePath}`,
    'Получи актуальную карточку и статус через MCP. Если MCP не подключён, попроси меня прислать промпт подключения из настроек пространства.',
  ].join('\n');
}

export function developmentPrompt(taskId, origin) {
  return taskPrompt(`Выполни задачу ${taskId}.`, origin);
}

export function reviewPrompt(taskId, origin) {
  return taskPrompt(`Проведи ревью задачи ${taskId} и связанного с ней PR.`, origin);
}
