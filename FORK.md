# FORK.md — upstream からの変更記録

この fork（`nansui01230/deepseek-harness`、upstream `shiguredo/deepseek-harness`、運用ブランチ `develop`）が upstream に加えた変更を一元管理する。upstream との rebase / merge 時は本ファイルの各項目と差分を対照する。ドキュメント（package README 含む）は upstream の記述のまま変更しない方針で、既定値の実効値は本書が記録する。

## 1. Unsigned desktop release build ワークフロー（新規）

- 追加ファイル: `.github/workflows/release-build-unsigned.yml`、`.github/workflows/actions.lock`
- GitHub-hosted ランナーで Windows x64 NSIS インストーラと macOS arm64 DMG を unsigned ビルドする。署名・Apple notarization・update feed 公開は走らない。成果物は Actions artifacts に 14 日間保持され、release には公開されない。
- desktop ジョブの起動は `workflow_dispatch` の `build_desktop: true` のみ（既定 false、`develop` push では走らない）。明示 dispatch 時の既定はバージョンモード `build-number`、app ID `com.deepseek.dsh`、必須更新ポリシー origin `https://update.invalid`。`develop` push が組むのは変更 4 の web サーバー同梱物（linux の 2 ルート + container image）だけ。
- desktop の Windows leg は `windows-2025` 固定。`windows-latest`（VS 18、MSVC 14.52+）では packaging stage が組む `packages/computer-use/app-cast` native build が `<experimental/coroutine>` の廃止エラー STL1011（error C2338）で失敗する（実測: run 52576258480）。windows-2025 は MSVC 14.4x 系で upstream の native Windows CI と同じ床。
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

## 4. web サーバー同梱物ジョブ（Linux/Windows/macOS）（変更）

`.github/workflows/release-build-unsigned.yml` に web サーバー向け同梱物を 2 本作るジョブを追加し、Linux x64・Windows x64・macOS arm64 の 3 プラットフォームを各ネイティブランナーでビルドする matrix にした（desktop の Electron インストーラを使わない場合、win/mac も web サーバー版で足り、署名問題はダウンロード時の SmartScreen / Gatekeeper 警告に縮退する）。同梱物はプラットフォーム別で、同じ成果物を他 OS で使うことはできない（single-exe はプラットフォーム別の Node 内蔵 SEA と node-pty native、node-tarball はプラットフォーム別の私有 Node ランタイムを同梱し、builder もネイティブビルドを強制する）。`workflow_dispatch` input は `server_bundles`（`both` / `single-exe` / `node-tarball` / `skip`、既定 `both`）、`server_platforms`（`all` / `linux` / `windows` / `macos`、dispatch 既定 `all`）、`build_desktop`（既定 false、true のときだけ desktop 2 ジョブを足す）の 3 本。`develop` push は既定値に関係なく `server_bundles=both` × `server_platforms=all` で 3 プラットフォーム × 2 ルートを組む（win/mac の web サーバー版を毎回揃える。desktop は組まない）。platform / bundle の選択は `server-plan` ジョブが 2 本の matrix JSON（`single_matrix` / `node_matrix`）へ展開する — job レベルの `if` は `matrix` コンテキストを読めないためで、upstream `build-exe-for-python-sdk.yml` の plan ジョブと同じ構成（job-level if は inputs のみで bundle ルートのスキップを決め、platform は matrix のエントリ数で決まる）。server ジョブの Windows レグは `windows-2025`（desktop と同じ固定で、イメージ変動からの偶発を防ぐ）。追加した `uses:` は同ファイル既存のロック済み action だけで、新 action は加えていない（plan ジョブに action 使用なし）。server 2 ジョブの step は全プラットフォーム bash で走り（upstream `build-exe-for-python-sdk.yml` も windows ランナーで bash install を使う実積に従う）、reg 書き込みの Developer Mode step だけネイティブ pwsh。

### single-exe（upstream の Python SDK ランタイム構築の再利用、linux-x64 / win-x64 / macos-arm64）

- 各ターゲットは自マシンでのビルド必須という builder 側制約に合わせて matrix 化し、`pnpm exec tsx scripts/build-exe-for-python-sdk.ts --targets=node24-linux-x64|node24-win-x64|node24-macos-arm64 --build-artifacts` を ubuntu-latest / windows-2025 / macos-latest で実行する。upstream `build-exe-for-python-sdk.yml` と同呼び出しで、`DSH_BUILD_CLIENT_PROFILE=official` も同一。closure 検証・`build:artifacts`・deploy・`pkg --sea` はスクリプト側が持つ。
- 成果物は実行ファイルと必須サイドカーと任意ダウンロードマニフェスト directory を tar.gz に固め、Actions artifact `dsh-server-single-exe-<platform>-<version>-<run id>-<attempt>` に保持する。`<version>` はルートの product version。Windows は `deepseek-harness-sdk-runtime-win-x64.exe` と `-rg.exe`、macOS は実行ファイルと `-rg` と node-pty の `-spawn-helper`、linux は従来どおり exe と `-rg`。
- サーバー運用: システム Node 不要。exe とサイドカーを同一ディレクトリに置き `DSH_HOME=<dir> ./deepseek-harness-sdk-runtime-<platform> web --host <具体アドレス>` で GUI を提供する。単独利用では `downloads.json` を無視してよい。
- upstream の wheel は Linux node-pty を manylinux 2.28 コンテナで再ビルドするが、本ジョブは行わず node-pty のターゲット prebuild / host install を使う。Linux host 要件は glibc 2.28 以上（Node 24 公式バイナリと同じ床）。
- exe のプラグイン集合は閉じている: プラグインマーケットや profile の `node_modules` への bare specifier 導入は exe から効かない。外部 cordis.yml からの相対パスプラグインは有効。プラグイン導入が必要なら node-tarball 側を使う。
- 署名はしない。Windows はダウンロードした exe に対して SmartScreen が警告を出す（詳細表示→実行は可能）、macOS はダウンロード時の quarantine 属性を `xattr -d com.apple.quarantine <path>` で外すか右クリック開きで起動できる。CI 自前でビルドした成果物を自マシンで展開するだけなら起動の妨げにはならない。

### node-tarball（私有 Node 同梱の production closure、linux-x64 / win-x64 / mac-arm64）

- 各プラットフォームのランナーで `pnpm run build:artifacts` 後、`scripts/verify-runtime-closure.ts --manifest deploy/server-closure/package.json`（変更 6 の静的ゲート）で網羅を確認し、`pnpm --filter dsh-server-closure deploy --prod` で web サーバー用 production closure を物性化する。deploy 設定は upstream の python closure と同一（`node-linker=hoisted`、`scripts/python-runtime-deploy.pnpmfile.mjs` 再利用）で、展開ツリーの壊れた symlink を検査する（pnpm の Windows directory link は junction で `find -xtype l` に引っかからないため、この検査は Linux/macOS で厳密、Windows では launcher smoke が closure を保証する）。
- Node ランタイムは `scripts/primary-runtime/lock.json` の `targets.<linux-x64|win-x64|mac-arm64>` が固定する tar.gz / zip を sha256 検証後に展開して同梱する（Windows の zip は system32 の bsdtar で展開）。レイアウトは `bin/dsh`（私有 `node/bin/node` で `app/node_modules/@deepseek-ai/dsh/lib/bin.js` を起動するランチャー。deploy root が依存専用 manifest なので CLI bin は hoisted closure 内に入る。バンドル内 `node/bin` を PATH 先頭に置く）、`app/`、`node/`、`versions.json`。Windows は追加で `bin/dsh.cmd` と `bin/pnpm.cmd` を持つ（私有 `node/node.exe` を使い、POSIX 版と同じく `bin` と `node` を PATH 先頭に置く）。artifact 名は `dsh-server-node-bundle-<platform>-<version>-<run id>-<attempt>`。
- pnpm も同梱する。版本はルート `package.json` の `packageManager`（CI と同じ固定値）から取り、npm tarball を `npm pack` で取得して sha256 を `versions.json` に記録する。`bin/pnpm` shim は bundle 私有 node で tarball の宣言 bin を起動し、`bin/dsh` ランチャーは bundle の `bin/` と `node/bin` を PATH 先頭に置くため、plugin-manager の PATH 解決（`pnpmCommand` 既定 `pnpm`）が bundle の pnpm に落ちる。
- サーバー運用: 解凍して `bin/dsh web --host <具体アドレス>`（Windows は `bin\dsh.cmd web --host <具体アドレス>`）を実行する。システム Node には触れない。プラグイン導入など npm route の機能は pnpm 同梱によりそのまま使える。
- CI のスモークは `dsh --help`、`dsh web --help`、`bin/pnpm --version`（私有 node で pnpm が起動すること）まで。web の起動には認証情報が必要なため、CI ではリッスンを起動しない。Windows レグは同じ smoke を `.cmd` 入口で実行する。

### container image（GHCR）

- 追加ファイル: `deploy/container/Dockerfile`、`deploy/container/entrypoint.sh`。node-tarball ジョブの linux レグのみで bundle から `docker build` し、`docker push` する（新 action は追加せず job レベルの `packages: write` と `GITHUB_TOKEN` を使う）。image は linux node-tarball route に付随するため、`server_bundles` が `single-exe` / `skip` のとき、および win/mac レグでは image は作られない。
- image 名は `ghcr.io/<repository owner の小文字化>/dsh-web-server`。tag は `<product version>-<commit 短縮>` を常に、`latest` を `develop` push のときだけ付与する。boolean input `push_container`（既定 true）を false にするとビルドのみで push しない。
- 土台は debian bookworm-slim に bubblewrap・git・ca-certificates・curl を入れたもので、Node と pnpm は image tag ではなく bundle 内の私有ランタイムを使う（版本の単一ソースは lock.json と `packageManager`）。`/usr/local/bin` に `dsh` と `pnpm` の symlink を置く。非 root user `dsh`、`DSH_HOME=/home/dsh/.dsh`、作業ディレクトリ `/workspace`、EXPOSE 3080。
- entrypoint は既定で container 自身のアドレスへ bind する（`dsh web` は wildcard bind を拒否するため。docker -p のフォワードは container IP へ届く）。`DSH_WEB_HOST` / `DSH_WEB_PORT` で上書き、追加引数は `dsh web` へそのまま渡る（`--trusted-host`、`--public-url`、TLS ペアなど）。
- container 内の sandbox 強制は host の namespace・seccomp 方針依存（必要なら `--security-opt seccomp=unconfined` 等）。未強制でも confined なコマンドだけが `SANDBOX_UNAVAILABLE` で fail closed し、サーバー自体は動作する。

## 5. apps/cli に cordis-plugin-group を依存追加（変更）

`pnpm run build` 系では workspace install が app-boot の peer として `@deepseek-ai/cordis-plugin-group` を置くが、`pnpm deploy --prod` は peer を自動導入しない。node-tarball の deploy root である `@deepseek-ai/dsh`（`apps/cli/package.json`）は vendored peer を `cordis` / `include` / `loader` / `timer` / `schemastery` だけ dependencies に上げていたため、deploy closure から group が抜け、launcher smoke（`dsh --help`）が `ERR_MODULE_NOT_FOUND: '@deepseek-ai/cordis-plugin-group'`（`dsh-app-boot/lib/index.js` の import）で失敗した（実測: run 52576258480 の node-tarball ジョブ）。upstream の python closure（`python/sdk-runtime/package.json`）は同じ peer を明示 dependencies に上げており、その前例に従って `apps/cli/package.json` の dependencies に `"@deepseek-ai/cordis-plugin-group": "workspace:~"` を追加した。

- `pnpm-lock.yaml` の `importers['apps/cli']` に `link:../../vendor/group` 相当の 3 行を同形式で追記。開発マシン（harness sandbox）は pnpm の atomic lock 書き込み（tmp → 既存ファイル rename）を許可しないため pnpm 自身の更新は使えず、追記は手編集。同一コマンドでの検証は不可。
- 検証: `pnpm install --frozen-lockfile --lockfile-only` が exit 0（manifest と lock の整合確認、lock 無変更）。`pnpm install --lockfile-only`（lock 書換え版）は sandbox の EPERM で実行できず、エスカレーションはユーザー却下。CI の `pnpm install --frozen-lockfile` で最終確認する。

## 6. web サーバー node bundle 専用 deploy root `dsh-server-closure`（新規）

変更 4 の node-tarball / container は deploy root に `@deepseek-ai/dsh` を使っていたが、harness の leaf package は cross-package import を `peerDependencies` 宣言に置く（例 `@deepseek-ai/dsh-agent` → `@deepseek-ai/dsh-scope`）ため、`pnpm deploy --prod` は peer を自動導入せず、デプロイツリーから大量の workspace package が欠落した。実測（win node-tarball run 52669440112 の bundle をユーザー起動、startup ログ）: `dsh web` の plugin 起動で 55 plugin が `ERR_MODULE_NOT_FOUND`（`@deepseek-ai/dsh-scope`、`dsh-attachment`、`dsh-session-data` 等）。CI smoke が `--help` までだったため linux leg / container にも同じ欠落が存在した。変更 5 の `cordis-plugin-group` はこのクラスの先頭だった。

- 対策: upstream python wheel の `dsh-python-runtime-closure`（`python/sdk-runtime`）と同じ形、依存列挙専用の私有 workspace package `deploy/server-closure/package.json`（name `dsh-server-closure`）を追加。dependencies は python closure と `apps/cli` の dependencies の和集合 201 種に、workspace peer BFS で閉じた追加 12 種（`dsh-experimental-worktree`、`dsh-mcp-manager`、`dsh-device-hub`、`dsh-host-directory-picker`、`dsh-computer-use`、speech-to-text / text-to-speech / translator / forge / api-terminal-controller / exec-host 系）と CLI 本体 `@deepseek-ai/dsh`（`apps/cli`）を足した 214 種。`pnpm-workspace.yaml` に glob を追加。
- workflow: deploy filter を `dsh-server-closure` へ変更、ランチャー起動先を `app/node_modules/@deepseek-ai/dsh/lib/bin.js`（hoisted closure 内）へ変更、deploy 前に `scripts/verify-runtime-closure.ts --manifest deploy/server-closure/package.json`（preset plugin と必須 workspace peer の網羅を検証する upstream 既存ゲート）を追加、deploy 直後に同 bin.js の存在を確認（初回 run 52709947447 は CLI 本体の列挙漏らしで smoke が `MODULE_NOT_FOUND`、bin.js 存在確認が smoke より早い失敗地点になる）。
- lockfile: pnpm の lock 更新（tmp→既存ファイル rename）は sandbox で不可、ゼロからの再生成は `ERR_PNPM_UNUSED_PATCH`（version pin の patch がゼロ解決と衝突）で不可。`pnpm-lock.yaml` の importers に `deploy/server-closure` の 214 エントリを同形式（`link:`、overrides の `cosmokit` / `schemastery` は `specifier: link:...`）でスプライスし、`pnpm install --frozen-lockfile --lockfile-only` exit 0 で整合検証済み。
- `dsh` CLI 側のコードは無変更（deploy root から hoisted closure 経由で同じ bin.js に解決される）。single-exe ルートは python closure 使用で当初から正常。

## 検証状況（2026-12-30 時点）

- `gh actions-lock --verify-local` は通過（ワークフロー 1 本・action 6 個の全 `uses:` に lockfile エントリあり）。
- 変更 2・3 のテスト（`base.spec.ts`、`product-analytics.spec.ts`、`session-telemetry-otel` の loader-composition e2e）はローカル未実行。push 後の CI、または `pnpm install` 後の `pnpm run test` で検証する。
- 変更 4 の 2 ジョブ（linux/win/mac matrix）はローカル未実行。YAML パース、job / matrix 条件式、step 内 bash スクリプト（launcher・`dsh.cmd` / `pnpm.cmd` 生成、`${PNPM_ENTRY//\//\\}` 展開）は静的に確認済み。`bash -n` はこの開発マシンで実行不可（WSL 無効、git-bash は harness sandbox で signal pipe 不可）のため、実ビルド時に CI で検証する。
- 変更 4 の初回 CI（run 52576258480、2026-12-30 push）: linux single-exe は成功。node-tarball は launcher smoke で group 欠落（→ 変更 5 で修正）、desktop windows は app-cast native build の STL1011（→ desktop を `windows-2025` 固定、既定で push 時に走らせない）。desktop mac は run 途中でキャンセル完了扱い（失敗ログなし）。
- 変更 4 の matrix 化初回 push（run 52580733056、0 秒で失敗）: ワークフロー parse 失敗。`Unrecognized named-value: 'matrix'` — job レベル `if` の `contains(..., matrix.os)` を GitHub のパーサは拒否する（`yaml` パーサでは通るためローカル静的確認では検出できず、upstream の plan ジョブコメントが根拠）。→ `server-plan` ジョブで matrix JSON を組み、job-level if から matrix 参照を除去して修正（2026-12-30）。原因本文は `POST /actions/workflows/<id>/dispatches` の 422 応答（job を起動せずに committed ワークフローの検証エラーを返す）で取得した。
- 修正後の push（run 52668421086、2026-12-30）: 成功。plan / linux single-exe（97MB）/ linux node-tarball（275MB、変更 5 の group 依存で launcher smoke 通過）/ container image push。desktop 2 ジョブは skipped。win/mac レグは linux のみの設定だったため未実行（次 push 以降 `server_platforms=all` 既定で走る）。
- 変更 4 の container image 追加（`docker build` / GHCR push ステップと `deploy/container/`）もローカル未実行。image ビルドと push は CI でのみ検証する。
