import { defineConfig } from 'vite';
import { writeFileSync } from 'node:fs';
import path from 'node:path';

// 表示の確認用に、別のフォルダの data を読ませるときだけ AREA3D_PUBLIC を指定する
const publicDir = process.env.AREA3D_PUBLIC || 'public';

// npm run dev のときだけ動く。登録画面の「保存」が public/data/trips.json を書き換える
function saveTrips() {
  return {
    name: 'save-trips',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/__save-trips', (req, res) => {
        if (req.method !== 'POST') {
          res.statusCode = 405;
          return res.end();
        }
        // 届いた分はバイトのまま集め、全部そろってから文字に直す。
        // 届いた分ごとに文字へ直すと、境目にまたがった日本語の文字が壊れる
        const chunks = [];
        req.on('data', (c) => chunks.push(c));
        req.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            if (!Array.isArray(data.flows)) throw new Error('flows がありません');
            writeFileSync(path.resolve(publicDir, 'data/trips.json'), JSON.stringify(data, null, 2) + '\n');
            res.end('ok');
          } catch (e) {
            res.statusCode = 400;
            res.end(String(e));
          }
        });
      });
    },
  };
}

export default defineConfig({
  // GitHub Pages では https://kisik-nskm.github.io/mobility-needs-3d/ の下で開くので、
  // プログラムと見た目の指定を、index.html からの相対パスで読み込ませる
  base: './',
  publicDir,
  plugins: [saveTrips()],
  build: { target: 'es2022' },
});
