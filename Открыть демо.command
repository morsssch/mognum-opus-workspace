#!/bin/zsh
set -eu
cd -- "${0:A:h}"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
port=4781
url="http://127.0.0.1:$port"
if /usr/bin/curl -fsS --max-time 2 "$url/api/session" | /usr/bin/grep -q '"demo":true'; then
  /usr/bin/open "$url"
  exit 0
fi
if ! command -v node >/dev/null; then
  print "Для запуска нужен Node.js 24 или новее."
  read -r '?Нажмите Enter, чтобы закрыть окно.'
  exit 1
fi
if [[ ! -f dist/client/index.html ]]; then
  print "Соберите интерфейс. В папке проекта выполните npm ci и npm run build."
  read -r '?Нажмите Enter, чтобы закрыть окно.'
  exit 1
fi
PORT=$port node ops/demo.mjs &
child=$!
trap 'kill "$child" 2>/dev/null || true' EXIT INT TERM
for i in {1..30}; do
  if /usr/bin/curl -fsS --max-time 1 "$url/api/session" 2>/dev/null | /usr/bin/grep -q '"demo":true'; then
    /usr/bin/open "$url"
    print "Демо открыто. Чтобы остановить его, нажмите Ctrl+C в этом окне."
    wait "$child"
    exit $?
  fi
  kill -0 "$child" 2>/dev/null || break
  sleep 0.3
done
print "Сервер демо не открылся. Проверьте сообщение выше или запустите npm run demo."
read -r '?Нажмите Enter, чтобы закрыть окно.'
exit 1
