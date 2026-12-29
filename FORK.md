# FORK.md — upstream からの変更記録

この fork（`nansui01230/deepseek-harness`、upstream `shiguredo/deepseek-harness`、運用ブランチ `develop`）が upstream に加えた変更を一元管理する。upstream との rebase / merge 時は本ファイルの各項目と差分を対照する。ドキュメント（package README 含む）は upstream の記述のまま変更しない方針で、既定値の実効値は本書が記録する。

## 1. Unsigned desktop release build ワークフロー（新規）

- 追加ファイル: `.github/workflows/release-build-unsigned.yml`、`.github/workflows/actions.lock`
- GitHub-hosted ランナーで Windows x64 NSIS インストーラと macOS arm64 DMG を unsigned ビルドする。署名・Apple notarization・update feed 公開は走らない。成果物は Actions artifacts に 14 日間保持され、release には公開されない。
- トリガー: `workflow_dispatch`（手動入力可）と `push`（`develop` ブランチのみ）。push ではデフォルト値で走る: バージョンモード `build-number`、app ID `com.deepseek.dsh`、必須更新ポリシー origin `https://update.invalid`。
- Windows の必須更新ポリシー origin は packaging が設定必須のため、解決不能な予約 TLD `update.invalid` を埋め込んでいる。パッケージ済みアプリは 10 分間隔でこの origin へポリシー取得を試みるが、DNS が解決できず送信ペイロードは外部に出ない。macOS unsigned ビルドはポリシー自体を持たない。unsigned ビルドは自動更新 feed も設定しない。
- action 参照は `gh actions-lock` で `.github/workflows/actions.lock` に SHA 固定済み（ロック解決はこのファイルに載ったワークフローにだけ適用され、既存の他ワークフローは従来のまま）。
- Dependabot の GitHub Actions 更新は upstream 既存の `.github/dependabot.yml`（`github-actions` ecosystem）がカバーするため、追加設定はない。

## 2. 外部送信機能を既定オフ化（変更）

private provider 利用時も機械的に外部へ送る経路を、ビルド成果物の既定として無効化した。

- `packages/bundle/base/cordis.patch.yml`: `session-telemetry-otel` 行の `config.mode` を `FEEDBACK_ONLY` → `DISABLED` に変更。OTel による Session ログのキャプチャ・Export が既定で全て無効（フィードバック時のアップロードも発生しない）。
- `packages/bundle/web-app/cordis.patch.yml`: `desktop-product-telemetry` と `product-analytics` の 2 行を `disabled: true` に変更（upstream では desktop / web プロファイルのみ条件付きマウント）。config ブロックは再有効化時に collector・shutdown 設定を維持するためそのまま残している。
- 再有効化手順: DSH_HOME の profile patch など後層で `session-telemetry-otel` 行に `mode: FEEDBACK_ONLY`、product 2 行に `disabled: false` を設定する。実行時 env の `DSH_TELEMETRY_DISABLED` / `DSH_TELEMETRY_MODE` は無効化方向にのみ効き、上記の既定を再有効化するには使えない。
- 変更していないもの: `session-log-deepseek`（upstream の既定 `enabled: false` の opt-in のまま）、クラッシュレポート（ローカルファイルのみで送信なし）、provider 通信（モデル呼出・OAuth 更新・catalog 更新は設定済み provider の endpoint のみ）、プラグインマーケット等はユーザー操作時のみ。

## 3. 変更 2 に伴うテスト適応（変更）

upstream のテストが古い既定値を固定していたため、fork の動作に合わせて更新した。

- `packages/bundle/base/tests/base.spec.ts`: `session-telemetry-otel` の mode 検証を `FEEDBACK_ONLY` → `DISABLED` に変更。
- `packages/bundle/web-app/tests/product-analytics.spec.ts`: 書き換え。製品ペアが profile・env によらず既定で disabled であることを検証するマトリクスと、後層パッチで再有効化した場合のマウント・イベント送信・collector 到達（desktop は dispose ドレイン、web はペイロード内容）を検証する 2 構成にした。
- `packages/session/session-telemetry-otel/tests/fixtures/telemetry.patch.yml`: e2e のフィクスチャが明示的に `mode: FEEDBACK_ONLY` を設定するようになった（shipped 既定が `DISABLED` のため、capture を検証するスモークは opt-in が必要）。

## 4. Linux web サーバー同梱物ジョブ（変更）

`.github/workflows/release-build-unsigned.yml` に Linux web サーバー向けの同梱物を 2 本作るジョブを追加し、`workflow_dispatch` へ `server_bundles` 選択 input（`both` / `single-exe` / `node-tarball` / `skip`、既定 `both`）を加えた。`develop` push では既定値のまま両方が走る。追加した `uses:` は同ファイル既存のロック済み action だけで、新 action は加えていない。

### single-exe（upstream の Python SDK ランタイム構築の再利用）

- `ubuntu-latest` で `pnpm exec tsx scripts/build-exe-for-python-sdk.ts --targets=node24-linux-x64 --build-artifacts` を実行する。upstream `build-exe-for-python-sdk.yml` の linux-x64 レグと同呼び出しで、`DSH_BUILD_CLIENT_PROFILE=official` も同一。closure 検証・`build:artifacts`・deploy・`pkg --sea` はスクリプト側が持つ。
- 成果物は `dist-exe/deepseek-harness-sdk-runtime-linux-x64`、必須サイドカーの `-rg`（ripgrep）、Python ブートストラップ用の任意ダウンロードマニフェスト `dist-exe/linux-x64/downloads.json` を tar.gz に固め、Actions artifact `linux-x64-server-single-exe-<version>-<run id>-<attempt>` に保持する。`<version>` はルートの product version。
- サーバー運用: システム Node 不要。exe と `-rg` を同一ディレクトリに置き `DSH_HOME=<dir> ./deepseek-harness-sdk-runtime-linux-x64 web --host <具体アドレス>` で GUI を提供する。単独利用では `downloads.json` を無視してよい。
- upstream の wheel は node-pty を manylinux 2.28 コンテナで再ビルドするが、本ジョブは行わず node-pty のターゲット prebuild を使う。host 要件は glibc 2.28 以上（Node 24 公式バイナリと同じ床）。
- exe のプラグイン集合は閉じている: プラグインマーケットや profile の `node_modules` への bare specifier 導入は exe から効かない。外部 cordis.yml からの相対パスプラグインは有効。プラグイン導入が必要なら node-tarball 側を使う。

### node-tarball（私有 Node 同梱の production closure）

- `pnpm run build:artifacts` 後、`pnpm --filter @deepseek-ai/dsh deploy --prod` で `@deepseek-ai/dsh` の production closure を物性化する。deploy 設定は upstream の python closure と同一（`node-linker=hoisted`、`scripts/python-runtime-deploy.pnpmfile.mjs` 再利用）で、展開ツリーの壊れた symlink を検査する。
- Node ランタイムは `scripts/primary-runtime/lock.json` 固定の `node-v<nodeVersion>-linux-x64.tar.gz` を sha256 検証後に展開して同梱する。レイアウトは `bin/dsh`（私有 `node/bin/node` で `app/lib/bin.js` を起動するランチャー。バンドル内 `node/bin` を PATH 先頭に置く）、`app/`、`node/`、`versions.json`。artifact 名は `linux-x64-server-node-bundle-<version>-<run id>-<attempt>`。
- pnpm も同梱する。版本はルート `package.json` の `packageManager`（CI と同じ固定値）から取り、npm tarball を `npm pack` で取得して sha256 を `versions.json` に記録する。`bin/pnpm` shim は bundle 私有 node で tarball の宣言 bin を起動し、`bin/dsh` ランチャーは bundle の `bin/` と `node/bin` を PATH 先頭に置くため、plugin-manager の PATH 解決（`pnpmCommand` 既定 `pnpm`）が bundle の pnpm に落ちる。
- サーバー運用: 解凍して `bin/dsh web --host <具体アドレス>` を実行する。システム Node には触れない。プラグイン導入など npm route の機能は pnpm 同梱によりそのまま使える。
- CI のスモークは `dsh --help`、`dsh web --help`、`bin/pnpm --version`（私有 node で pnpm が起動すること）まで。web の起動には認証情報が必要なため、CI ではリッスンを起動しない。

### container image（GHCR）

- 追加ファイル: `deploy/container/Dockerfile`、`deploy/container/entrypoint.sh`。node-tarball と同じジョブ内で bundle から `docker build` し、`docker push` する（新 action は追加せず job レベルの `packages: write` と `GITHUB_TOKEN` を使う）。image は node-tarball route に付随するため、`server_bundles` が `single-exe` / `skip` のとき image は作られない。
- image 名は `ghcr.io/<repository owner の小文字化>/dsh-web-server`。tag は `<product version>-<commit 短縮>` を常に、`latest` を `develop` push のときだけ付与する。boolean input `push_container`（既定 true）を false にするとビルドのみで push しない。
- 土台は debian bookworm-slim に bubblewrap・git・ca-certificates・curl を入れたもので、Node と pnpm は image tag ではなく bundle 内の私有ランタイムを使う（版本の単一ソースは lock.json と `packageManager`）。`/usr/local/bin` に `dsh` と `pnpm` の symlink を置く。非 root user `dsh`、`DSH_HOME=/home/dsh/.dsh`、作業ディレクトリ `/workspace`、EXPOSE 3080。
- entrypoint は既定で container 自身のアドレスへ bind する（`dsh web` は wildcard bind を拒否するため。docker -p のフォワードは container IP へ届く）。`DSH_WEB_HOST` / `DSH_WEB_PORT` で上書き、追加引数は `dsh web` へそのまま渡る（`--trusted-host`、`--public-url`、TLS ペアなど）。
- container 内の sandbox 強制は host の namespace・seccomp 方針依存（必要なら `--security-opt seccomp=unconfined` 等）。未強制でも confined なコマンドだけが `SANDBOX_UNAVAILABLE` で fail closed し、サーバー自体は動作する。

## 検証状況（2026-12-30 時点）

- `gh actions-lock --verify-local` は通過（ワークフロー 1 本・action 6 個の全 `uses:` に lockfile エントリあり）。
- 変更 2・3 のテスト（`base.spec.ts`、`product-analytics.spec.ts`、`session-telemetry-otel` の loader-composition e2e）はローカル未実行。push 後の CI、または `pnpm install` 後の `pnpm run test` で検証する。
- 変更 4 の 2 ジョブはローカル未実行。YAML パース、job 条件、launcher スクリプトの整形は静的に確認済み。実際のビルドは `develop` push または `workflow_dispatch`（`server_bundles` 選択）で検証する。
- 変更 4 の container image 追加（`docker build` / GHCR push ステップと `deploy/container/`）もローカル未実行。image ビルドと push は CI でのみ検証する。
