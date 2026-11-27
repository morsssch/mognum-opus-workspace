#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

root=/srv/mognum-platform
source_repo=$root/source
env_file=$root/workspace.env
db=$root/data/workspace.sqlite
unit=mognum-platform.service
node_dir=$root/runtime/current/bin
export PATH=$node_dir:$PATH

die() { printf '%s\n' "$*" >&2; exit 1; }
[[ -r "$env_file" && -x "$node_dir/node" ]] || die 'Подготовьте Node.js и workspace.env.'
mkdir -p "$root"/{releases,data,backups}
exec 9>"$root/deploy.lock"
flock -n 9 || die 'Уже выполняется деплой или резервное копирование.'

active=$(readlink -f "$root/current" || true)
previous=$(readlink -f "$root/previous" || true)
[[ -L "$root/current" ]] || active=
[[ -L "$root/previous" ]] || previous=
if [[ -n "$active" || -e "$db" ]]; then
  [[ -s "$db" ]] || die 'Рабочая база отсутствует или пуста.'
fi

backup() {
  node "$1/ops/backup.mjs" "$db" "$root/backups/workspace-$(date -u +%Y%m%dT%H%M%S)-$$.sqlite"
}

set_release() {
  ln -sfn "$2" "$root/.$1.next"
  mv -Tf "$root/.$1.next" "$root/$1"
}

check_service() {
  local host
  host=$(node --env-file="$env_file" -p 'new URL(process.env.PUBLIC_ORIGIN).host')
  for ((attempt=0; attempt<20; attempt++)); do
    if curl -fs --max-time 2 -H "Host: $host" http://127.0.0.1:3000/health >/dev/null; then return; fi
    sleep 1
  done
  return 1
}

case ${1:-} in
  deploy)
    revision=${2:-}
    [[ "$revision" =~ ^[a-f0-9]{40}$ ]] || die 'Передайте полный SHA проверенного коммита.'
    git -C "$source_repo" fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
    git -C "$source_repo" merge-base --is-ancestor "$revision" refs/remotes/origin/main ||
      die 'Коммит отсутствует в истории origin/main.'
    target=$root/releases/$revision
    if [[ ! -d "$target" ]]; then
      stage=$(mktemp -d "$root/releases/.stage.XXXXXX")
      trap 'rm -rf -- "$stage"' EXIT
      git -C "$source_repo" archive "$revision" | tar -x -C "$stage"
      (cd "$stage" && npm ci --include=dev && npm run build)
      mv "$stage" "$target"
      trap - EXIT
    fi
    ;;
  backup)
    [[ -d "$active" ]] || die 'Сначала разверните приложение.'
    backup "$active"
    exit
    ;;
  rollback)
    [[ -d "$previous" ]] || die 'Предыдущего выпуска пока нет.'
    target=$previous
    ;;
  *) die 'Команды: deploy SHA, backup, rollback.' ;;
esac

[[ -s "$target/dist/client/index.html" ]] || die 'Выпуск собран не полностью.'
if [[ "$target" == "$active" ]]; then
  check_service
  exit
fi
if [[ ! -e "$db" ]]; then
  (cd "$target" && node --env-file="$env_file" server.mjs --init-db)
fi
backup "${active:-$target}"
set_release current "$target"
if systemctl --user restart "$unit" && check_service; then
  if [[ -n "$active" ]]; then set_release previous "$active"; fi
  printf 'Активный выпуск: %s\n' "${target##*/}"
  exit
fi

if [[ -n "$active" ]]; then
  set_release current "$active"
  systemctl --user restart "$unit" && check_service || printf 'Предыдущий выпуск не ответил. Проверьте журнал сервиса.\n' >&2
else
  systemctl --user stop "$unit"
  unlink "$root/current"
fi
die 'Обновление не прошло проверку. Резервная копия сохранена.'
