import { defineConfig } from 'vite';

// 배포용 빌드에서만 "서버로 아무것도 보내지 않는다"를 브라우저가 강제하도록
// 보안 규칙(CSP)을 index.html에 넣는다. connect-src 'self' = fetch/XHR/WebSocket을 자기 사이트로만 허용(외부 서버 차단).
// (개발 서버는 화면 자동 새로고침에 WebSocket을 쓰므로 build 때만 적용)
const privacyCsp = {
  name: 'audhat-privacy-csp',
  apply: 'build',
  transformIndexHtml(html) {
    const csp = [
      "default-src 'self'",
      "connect-src 'self'", // 자기 자신(음원 같은 정적 파일)만 읽을 수 있고 외부 서버로는 못 나간다
      "img-src 'self' data: blob:",
      "media-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "script-src 'self'",
      "worker-src 'self' blob:",
      "form-action 'none'",
    ].join('; ');
    return html.replace(
      '<head>',
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}" />`
    );
  },
};

export default defineConfig(({ mode }) => ({
  // demo build only: `vite build --mode demo` (npm run build:demo) turns the demo flag on; every other build gets ''
  define: { 'import.meta.env.VITE_AUDHAT_DEMO': JSON.stringify(mode === 'demo' ? '1' : '') },
  base: './', // 어디에 올려도(하위 폴더 포함) 경로가 깨지지 않게
  plugins: [privacyCsp],
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
    // Step 8: the screen-flow tests poll with a time limit (8 s). The default per-test limit (5 s) could cut them off on a loaded machine
    // (one flow test failed once that way), so the per-test limit is raised; a test that really hangs still fails.
    testTimeout: 15000,
  },
}));
