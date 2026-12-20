import { defineConfig } from 'vite';

// 서버 빌드: `npm run server:build` -> dist-server/index.js (서버), dist-server/createAdmin.js (첫 관리자 만들기).
// JSON 설정 파일을 불러오는 src/ 코드를 그대로 쓰려고 vite로 묶는다(npm 패키지는 묶지 않고 node_modules에서 읽는다).
export default defineConfig({
  publicDir: false, // 음원 등 public/ 폴더를 서버 빌드에 복사하지 않는다
  build: {
    ssr: true,
    outDir: 'dist-server',
    emptyOutDir: true,
    target: 'node24',
    rollupOptions: { input: { index: 'server/index.js', createAdmin: 'server/cli/createAdmin.js', backup: 'server/cli/backup.js' }, output: { entryFileNames: '[name].js' } },
  },
});
