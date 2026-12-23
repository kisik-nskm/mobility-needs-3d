# CLAUDE.md

西鎌倉周辺移動ニーズマップのリポジトリ。起動、登録、公開の方法は `README.md` にある。

複数の Claude のアカウントから作業する。会話は互いに引き継がれないので、作業を始めるときに `AGENT_HISTORY.md` と、開いている Issue を読む。同じ PC で同じ設定フォルダ（`~/.claude`）を使う場合、メモリの保存先は共通になる。

## 守ること

- commit、push、pull request の作成と merge の前に、差分を要約して示し、利用者の承認を得る。`main` に入った変更は、そのまま公開ページに出る。
- 写し元のリポジトリとは別々に管理する。利用者の明示の指示が無い限り、写し元の変更を取り込まず、ここの変更を写し元へ送らない。写し元をリモートに登録しない。
- このリポジトリは Public。Issue、pull request、コミットメッセージ、`agent-history/` を含めて、秘密情報、個人を特定できる内容、利用者の勤務先の情報を書かない。
- 利用者が求めていない表示、文言、操作は変えない。
- 出典の表示（`index.html` の `#credit`）を消さない。

## 作業の進め方

- `main` からブランチを作って変更し、pull request で `main` に入れる。
- 変更の前後に `npm test` と `npm run build` を実行する。
- ブラウザーを操作できないときは、画面の表示を確かめたことにしない。`npm run dev -- --port 5183` で開く画面と、見てほしい点を利用者に示して、確認を頼む。
- 何をなぜ変えたか、不具合の原因、利用者が決めたことを `agent-history/<日付>-<内容>.md` に書き、`AGENT_HISTORY.md` に 1 行加える。

## GitHub の認証

リポジトリの持ち主は `kisik-nskm`。`gh` にほかのアカウントでもログインしている PC では、`gh auth switch` で切り替えず、`gh` を使うターミナルの中だけで次を指定する。

```powershell
$env:GH_TOKEN = gh auth token --user kisik-nskm
```

## コードの注意

- `src/editor.js` の登録画面は `npm run dev` のときだけ読み込まれる。公開するファイルに入れない。
- 公開ページは `/mobility-needs-3d/` の下で開く。ファイルは相対パスで読み込む（`vite.config.js` の `base`）。
- `public/data/trips.json` は登録画面の「保存」が書き換える。登録内容を直接書き換えるときは、`places` の `id` と、`flows` の `from`・`to` の対応を保つ。
