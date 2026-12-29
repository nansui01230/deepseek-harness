#!/bin/sh
# fork の dsh web サーバー image エントリポイント。
# dsh web は wildcard bind を拒否するため、既定は container 自身のアドレスに
# bind する（docker -p のフォワードは container IP へ届く）。DSH_WEB_HOST と
# DSH_WEB_PORT で上書きし、追加引数は dsh web へそのまま渡す
# （--trusted-host、--public-url、--tls-cert/--tls-key など）。
host="${DSH_WEB_HOST:-$(hostname -i | awk '{print $1}')}"
exec dsh web --host "$host" --port "${DSH_WEB_PORT:-3080}" "$@"
