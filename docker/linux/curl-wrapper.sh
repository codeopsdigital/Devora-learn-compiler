#!/bin/sh
# curl, except that localhost ports published by the simulated containers are answered by the
# docker simulator. Every other address goes to the real curl.
real=/usr/bin/curl
state=/home/student/.docker-sim/state.json
[ -f "$state" ] || exec $real "$@"

url=""
head=""
for a in "$@"; do
  case "$a" in
    -I|--head) head=1 ;;
    -*) ;;
    *) url="$a" ;;
  esac
done
rest=${url#http://}
case "$rest" in
  localhost:*|127.0.0.1:*) ;;
  *) exec $real "$@" ;;
esac
hostport=${rest%%/*}
port=${hostport#*:}
case "$rest" in
  */*) path=/${rest#*/} ;;
  *) path=/ ;;
esac
case "$port" in
  ''|*[!0-9]*) exec $real "$@" ;;
esac
body=$(/usr/local/bin/docker __http "$port" "$path")
rc=$?
case $rc in
  0) ;;
  52) echo "curl: (52) Empty reply from server" >&2; exit 52 ;;
  *) exec $real "$@" ;;
esac
if [ -n "$head" ]; then
  printf 'HTTP/1.1 200 OK\r\nServer: nginx/1.27.3\r\nContent-Type: text/html\r\nConnection: keep-alive\r\n\r\n'
else
  printf '%s\n' "$body"
fi
