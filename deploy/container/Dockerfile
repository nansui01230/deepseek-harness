# dsh web サーバー image（fork 専用の成果物）。ビルド context は
# node-bundle ジョブのステージングで、bundle/（bin/ app/ node/ pnpm/
# versions.json）と entrypoint.sh を含む。Node と pnpm は image tag ではなく
# bundle 内の私有ランタイム（版本の単一ソースは lock.json と packageManager）。
FROM debian:bookworm-slim

# bubblewrap は dsh-sandbox-local の Linux sandbox runner。container 内の
# 強制有効化は host の namespace 方針依存で、必要なら
# --security-opt seccomp=unconfined などの追加指定が要る（無効時は
# confined なコマンドだけが SANDBOX_UNAVAILABLE で fail closed し、サーバーは動く）。
# git は worktree / GitHub ツール用、curl は運用確認用。
RUN apt-get update \
  && apt-get install -y --no-install-recommends bubblewrap git ca-certificates curl \
  && rm -rf /var/lib/apt/lists/*

COPY bundle/ /opt/dsh/
COPY entrypoint.sh /usr/local/bin/dsh-web
RUN ln -s /opt/dsh/bin/dsh /usr/local/bin/dsh \
  && ln -s /opt/dsh/bin/pnpm /usr/local/bin/pnpm \
  && chmod 755 /usr/local/bin/dsh-web

RUN useradd --create-home --uid 1000 dsh \
  && mkdir -p /workspace \
  && chown dsh:dsh /workspace
ENV DSH_HOME=/home/dsh/.dsh
WORKDIR /workspace
USER dsh
EXPOSE 3080
ENTRYPOINT ["/usr/local/bin/dsh-web"]
