#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

home=${MOGNUM_HOME:-/opt/mognum-opus}
source_repo=$home/source
releases=$home/releases
backups=$home/backups
state=$home/releases.state
export MOGNUM_ENV_FILE=$home/workspace.env
export MOGNUM_DATA_DIR=$home/data
project=${MOGNUM_PROJECT:-mognum-opus}
db=$MOGNUM_DATA_DIR/workspace.sqlite

die() { printf '%s\n' "$*" >&2; exit 1; }
[[ "$home" = /* && -f "$MOGNUM_ENV_FILE" && -d "$MOGNUM_DATA_DIR" && -d "$backups" ]] ||
  die 'Подготовьте workspace.env и существующие каталоги data и backups.'
mkdir -p "$releases"
exec 9>"$home/deploy.lock"
flock -n 9 || die 'Выполняется другое обновление или резервное копирование.'

active=
previous=
if [[ -f "$state" ]]; then
  { IFS= read -r active; IFS= read -r previous; } < "$state"
  [[ "$active" =~ ^[a-f0-9]{40}$ && ( -z "$previous" || "$previous" =~ ^[a-f0-9]{40}$ ) ]] ||
    die 'Указатели версий повреждены.'
fi
if [[ -n "$active" || -e "$db" ]]; then
  [[ -f "$db" && -s "$db" ]] || die "Рабочая база отсутствует или пуста: $db"
fi

compose() {
  local revision=$1
  shift
  MOGNUM_RELEASE=$revision docker compose -p "$project" -f "$releases/$revision/compose.yaml" "$@"
}

backup() {
  local revision=$1 name
  name="workspace-$(date -u +%Y%m%dT%H%M%SZ)-${revision:0:12}-$$.sqlite"
  compose "$revision" run --rm --no-deps -T -v "$backups:/backup" workspace \
    node ops/backup.mjs /data/workspace.sqlite "/backup/$name"
  printf 'Проверенная резервная копия: %s/%s\n' "$backups" "$name"
}

case ${1:-deploy} in
  backup)
    [[ -n "$active" ]] || die 'Сначала запустите рабочее пространство.'
    backup "$active"
    exit
    ;;
  rollback)
    [[ -n "$previous" ]] || die 'Предыдущая версия отсутствует.'
    target=$previous
    ;;
  deploy)
    git -C "$source_repo" fetch --no-tags origin refs/heads/main:refs/remotes/origin/main
    target=$(git -C "$source_repo" rev-parse --verify refs/remotes/origin/main^{commit})
    if [[ "$target" = "$active" ]]; then
      printf 'Текущая версия уже установлена: %s\n' "$active"
      exit
    fi
    if [[ -n "$active" ]] && ! git -C "$source_repo" merge-base --is-ancestor "$active" "$target"; then
      die 'origin/main не продолжает установленный коммит. Проверьте историю перед обновлением.'
    fi
    if [[ ! -f "$releases/$target/compose.yaml" ]]; then
      [[ ! -e "$releases/$target" ]] || die 'Каталог выпуска повреждён.'
      staging=$(mktemp -d "$releases/.stage.XXXXXX")
      git -C "$source_repo" archive "$target" | tar -x -C "$staging"
      [[ -f "$staging/compose.yaml" && -f "$staging/Dockerfile" ]] || die 'В коммите нет комплекта деплоя.'
      mv "$staging" "$releases/$target"
    fi
    ;;
  *) die 'Команды: deploy, backup, rollback.' ;;
esac

if ! docker image inspect "mognum-opus-workspace:$target" >/dev/null 2>&1; then
  compose "$target" build workspace
fi

# Only explicit provisioning may create a database. The normal container requires an existing file.
if [[ ! -e "$db" ]]; then
  compose "$target" run --rm --no-deps -T workspace node server.mjs --init-db
fi

restore_service() {
  local rc=$?
  trap - EXIT INT TERM
  if (( rc == 0 )); then return; fi
  printf 'Обновление прервано. Восстанавливаем предыдущую версию приложения.\n' >&2
  if [[ -n "$active" ]]; then
    compose "$active" up -d --no-build --wait --wait-timeout 60 workspace ||
      printf 'Предыдущая версия не запустилась. База сохранена. Проверьте логи контейнера.\n' >&2
  else
    compose "$target" stop workspace || true
  fi
  exit "$rc"
}

trap restore_service EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ -n "$active" ]]; then
  compose "$active" stop workspace
fi
backup "${active:-$target}"
compose "$target" up -d --no-build --wait --wait-timeout 60 workspace
printf '%s\n%s\n' "$target" "$active" > "$state.new"
mv -f "$state.new" "$state"
trap - EXIT INT TERM
printf 'Рабочая версия: %s\n' "$target"
