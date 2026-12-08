# C Program Checker

A responsive, beginner-friendly C programming lab. The static frontend is designed for GitHub Pages. Students can edit C source, upload an image or PDF for OCR extraction, review extracted text, use sample programs, and see Dev-C++-style results and plain-language compiler help.

## Important: compiler mode

GitHub Pages only serves static files; it cannot run a C compiler. The frontend is honest about this: without a configured compiler it will not claim that a program was actually compiled. For real execution, deploy the optional API below and configure its URL in the page. The API forwards source to Piston's isolated execution service; it does not invoke a shell or compile untrusted programs on its own host. For a fully offline browser compiler, add a reviewed WASM compiler adapter implementing `window.CLabCompiler.run(source)` (documented in `app.js`); no compiler binary is bundled in this starter.

## Features

- Responsive dark editor and console inspired by desktop C IDEs.
- Starter code, sample programs, copy/reset, keyboard shortcut (Ctrl/⌘ + Enter), and line/character counts.
- Image OCR with Tesseract.js and PDF page rendering with PDF.js. Recognition is local in the browser; extracted code stays editable and is never run automatically.
- Compiler diagnostic display with beginner-friendly rule explanations. Raw compiler output remains visible.
- Optional backend with input size limits, request rate limiting, origin allowlist, timeouts, security headers, and external sandboxed execution.
- GitHub Pages deployment through Actions; no frontend secret is needed.

## Local preview

Serve this directory using any static file server, for example:

```sh
python -m http.server 8000
```

Then visit `http://localhost:8000`. OCR libraries and fonts load from public CDNs; OCR/PDF extraction needs an internet connection.

## Deploy the frontend to GitHub Pages

1. Create a GitHub repository named `c-program-checker` and push the contents of this folder to its `main` branch.
2. In the repository, open **Settings → Pages** and select **GitHub Actions** as the build and deployment source.
3. The included workflow publishes the site on every push to `main`. The URL will be shown in the workflow deployment summary.

No build step or GitHub token is required by the frontend. To use a custom domain, configure it in Pages and add the appropriate DNS records.

## Deploy the optional API

Deploy `backend/` to a Node 20+ container host that supports outbound HTTPS. For example:

```sh
cd backend
npm ci
ALLOWED_ORIGINS=https://YOUR-USER.github.io npm start
```

For a project Pages URL, allowlist its exact origin, such as `https://YOUR-USER.github.io`. Set `PORT` if required by your host, `RATE_LIMIT_PER_MINUTE` to tune the per-IP limit (default 12), and optionally `PISTON_URL` to a trusted compatible Piston endpoint. The default endpoint is public and has its own availability and usage policies; for a production classroom, use an institution-controlled isolated service and review its privacy/retention terms.

Configure the deployed API URL without embedding any credential in the static site. In `app.js`, replace the `backendURL` initializer with your public API base URL, or add `<meta name="c-checker-api" content="https://YOUR-API.example.com">` in `index.html`. The API URL is public configuration, not a secret. Never put an API key in frontend files or Pages settings. If your backend needs a private provider credential, store it only in the backend host's secret environment settings.

The browser sends only the submitted source to the configured API when Run is pressed. It sends no image/PDF to the backend. The service currently uses empty standard input, so programs that require interactive input will need stdin controls added to the interface.

### Backend limits and safety notes

- Source is limited to 50 KB and backend request rate is limited per IP.
- CORS only returns an allow-origin header for configured origins. CORS is a browser policy, not user authentication; public endpoints can still receive non-browser requests. Add an auth mechanism or classroom gateway before exposing a high-volume service.
- The API applies a 10-second upstream deadline and asks the isolated executor for compile/run time and memory limits. Never replace the isolated executor with a local shell compiler unless you also deploy a hardened per-job sandbox.
- Do not use this for secrets or sensitive student submissions. Configure provider and host retention controls appropriate to your institution.

## Add a browser WASM compiler

For offline compilation, bundle a maintained C/C++ WebAssembly toolchain as a dedicated Web Worker. It should expose `window.CLabCompiler.run(source)` and return `{ok:true, stdout, stderr, exitCode}` or `{ok:false, error, diagnostic}`. Keep compilation and execution isolated in the worker, cap memory and runtime, disable network/process APIs, and pin/review the toolchain release. Do not load arbitrary compiler scripts supplied by end users. The UI will select this adapter when `window.CLabCompiler.run` exists and no backend URL is configured.

## OCR notes

The app recognizes English text in up to eight PDF pages and supports images up to 12 MB. OCR can confuse punctuation and indentation, especially in handwriting. Always review and edit recognized code before compiling. Scanned PDFs are rendered as images locally; no OCR service key is required.

## Development checks

```sh
node --check app.js
node --check backend/server.js
cd backend && npm install && npm start
```

Open `/health` to confirm the API process is available. A real compile request also requires the configured Piston-compatible service to be reachable.

## License

MIT. See [LICENSE](LICENSE).
