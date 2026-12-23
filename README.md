# 西鎌倉周辺移動ニーズマップ

Mobility Needs Map Around West Kamakura

西鎌倉駅を中心とする半径 5km の 3D の地図の上に、誰が、どこからどこへ、何のために移動するか（したいか）を、道路に沿って動く光の点で表すサイトです。

**公開ページ：** https://kisik-nskm.github.io/mobility-needs-3d/

## 地図の見方

- 画面の上の「朝」「日中」「夜」「全て」を押すと、表示する移動が切り替わります。
- 動いている点や線をクリックすると、その移動の解説が出ます。
- `MOVIE MODE` を ON にすると、移動を 1 件ずつ順に見せます。自分で地図を動かすときは OFF にします。
- 左ドラッグで移動、右ドラッグで回転、ホイールで拡大・縮小します。`N` を押すと北が上になります。

## パソコンで動かす

[Node.js](https://nodejs.org/) 24 で動作を確かめています。初回だけ、このリポジトリのフォルダで次を実行します。

```powershell
npm ci
```

| コマンド | すること |
|---|---|
| `npm run dev -- --port 5183` | 登録画面の付いた地図を http://localhost:5183 で開けるようにする |
| `npm run view` | 公開ページと同じ表示を http://localhost:5185 で開けるようにする |
| `npm test` | テストを実行する |
| `npm run build` | 公開するファイルを `dist/` に書き出す |
| `npm run build:offline` | インターネットの無い所で開ける 1 つの HTML を `offline/` に書き出す |

## 地点・範囲と移動を登録する

1. `npm run dev -- --port 5183` を実行し、http://localhost:5183 を開きます。
2. 画面の上の「登録」を押します。
3. 「1. 地点・範囲」で「名前」を入力し、「地点を選ぶ」か「範囲をなぞる」を押して地図の上で場所を選び、「地点・範囲を追加」を押します。
4. 「2. 移動」で「時間帯」「移動する人」「目的カテゴリ」「目的の内容」「どこから」「どこへ」「場面」を入力し、「移動を追加」を押します。動きだけを出すときは「解説なしのルート（動きだけを出す）」にチェックを入れます。
5. 「保存（public/data/trips.json）」を押します。「public/data/trips.json に保存しました。」と出れば、保存は終わりです。
6. 公開ページに出すには、`public/data/trips.json` の変更を `main` に入れます。

登録した文は、公開ページとこのリポジトリの両方で誰でも読めます。氏名、住所、電話番号など、個人を特定できる内容は書かないでください。

## 公開の仕組み

`main` に push すると、GitHub Actions（`.github/workflows/pages.yml`）がテストとビルドをして、GitHub Pages に公開します。結果は [Actions](https://github.com/kisik-nskm/mobility-needs-3d/actions) で確かめられます。テストかビルドに失敗したときは公開されず、公開ページは前のままです。

## ファイル

| 場所 | 内容 |
|---|---|
| `src/` | 地図、移動の表示、解説、登録画面のプログラム |
| `public/data/trips.json` | 登録した地点・範囲と移動 |
| `public/data/roads.json` | 道路 |
| `public/data/terrain.bin`、`terrain.json` | 標高 |
| `tools/` | 道路と標高のデータを作るプログラム、テスト |
| `agent-history/`、`AGENT_HISTORY.md` | 変更の理由と決定の記録 |

### 道路と標高のデータを作り直すとき

- 道路：`npm run data:osm` で OpenStreetMap から取得し、`npm run data:roads` で `public/data/roads.json` を作ります。
- 標高：国土地理院の[基盤地図情報ダウンロードサービス](https://service.gsi.go.jp/kiban/)から、数値標高モデルの DEM5A・DEM5B・DEM5C（2次メッシュ 523973・523974・533903・533904）を入手して `source/dem/` に入れ、`npm run data:dem` を実行します。`source/dem/` はこのリポジトリに入りません。

## データの出典

- 標高：基盤地図情報 数値標高モデル（国土地理院）を加工して作成
- 道路：© [OpenStreetMap](https://www.openstreetmap.org/copyright) contributors。`public/data/roads.json` は OpenStreetMap のデータを加工したもので、[Open Database License](https://opendatacommons.org/licenses/odbl/) で提供します。

## 元のリポジトリとの関係

このリポジトリは、別のリポジトリで作った地図を 2026-12-23 に写して始めたものです。以後は別々に管理し、互いの変更を自動で取り込むことはありません。
