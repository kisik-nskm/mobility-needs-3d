// 架空の標高と架空の移動（.test-public）を読ませて、開発用サーバーを起動する。
import { createServer } from 'vite';
import path from 'node:path';

process.env.AREA3D_PUBLIC = path.resolve(import.meta.dirname, '..', '..', '.test-public');
const server = await createServer({ server: { port: 5184, strictPort: true } });
await server.listen();
server.printUrls();
